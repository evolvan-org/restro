import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type CreateRecipeDraftRequest,
  dishKey,
  normalizeName,
  type PortionStyle,
  type RecipeDraft,
  type RecipeDraftLine,
  recipeDraftLineSchema,
  recipeDraftSchema,
} from '@rms/api-contract';

import { errorDiagnostics } from '../../common/logging/error-diagnostics';
import {
  IngredientCatalogService,
  RecipeTemplateRepository,
} from '../catalog/ingredient-catalog.service';
import type { AiJobHandler, JobOutcome, JobRunContext } from '../jobs/ai-job-runner';
import { AiJobsRepository } from '../jobs/ai-jobs.repository';
import { RECIPE_SCHEMA, recipePrompt, recipeSystem } from '../prompts/prompts';
import {
  AI_PROVIDER,
  AI_STREAM_RESUME_ATTEMPTS,
  type AiProvider,
  AiStreamInterruptedError,
  AiUnavailableError,
  resumeDelay,
} from '../provider/ai-provider';
import { JsonArrayStream } from '../streaming/json-array-stream';
import { decimalOrNull } from './row-mapping';

const BATCH_SIZE = 10;
/** Drafts below this confidence aren't cached for other restaurants. */
const CACHE_MIN_CONFIDENCE = 60;

type Dish = CreateRecipeDraftRequest['dishes'][number];
export type RecipeJobInput = Pick<CreateRecipeDraftRequest, 'portionStyle' | 'dishes'>;

/** Letters, spaces and `' & -` only, and short: too little room to carry instructions. */
function isPlainText(value: string): boolean {
  return /^[\p{L}\p{M}' &-]*$/u.test(value) && value.length <= 60 && value.split(/ +/).length <= 8;
}

/**
 * Whether a dish may use the cache shared by all restaurants. The key is a normalised name, so
 * anything it would drop (brackets, numbers) must not reach the model for a cached draft.
 */
function isShareable(dish: Dish): boolean {
  return isPlainText(dish.name) && isPlainText(dish.category) && dishKey(dish.name) !== '';
}

function cacheKey(dish: Dish): string {
  return `${dishKey(dish.name)}${dish.dietType ? `|${dish.dietType}` : ''}`;
}

/** Calls of up to 10 dishes. Shareable dishes never share a call with the others. */
function toBatches(dishes: readonly Dish[]): Dish[][] {
  const groups = [dishes.filter(isShareable), dishes.filter((dish) => !isShareable(dish))];
  return groups.flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / BATCH_SIZE) }, (_, index) =>
      group.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
    ),
  );
}

/** The lines with the catalog's own spelling, or null if any ingredient is not in the catalog. */
function catalogLines(
  lines: readonly RecipeDraftLine[],
  names: readonly string[],
): RecipeDraftLine[] | null {
  const byKey = new Map(names.map((name) => [normalizeName(name), name]));
  const mapped = lines.flatMap((line) => {
    const name = names.includes(line.ingredient)
      ? line.ingredient
      : byKey.get(normalizeName(line.ingredient));
    return name ? [{ ...line, ingredient: name }] : [];
  });
  return mapped.length === lines.length ? mapped : null;
}

function mapLines(raw: unknown): RecipeDraftLine[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((value: unknown) => {
    const line = (value ?? {}) as Record<string, unknown>;
    const quantity = decimalOrNull(line.quantity);
    const parsed = recipeDraftLineSchema.safeParse({
      ingredient: typeof line.ingredient === 'string' ? line.ingredient.trim().slice(0, 150) : '',
      quantity,
      unit: line.unit,
      confidence: Math.max(0, Math.min(100, Math.round(Number(line.confidence) || 50))),
    });
    if (!parsed.success || !(Number(parsed.data.quantity) > 0)) return [];
    const key = parsed.data.ingredient.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [parsed.data];
  });
}

/**
 * Drafts one recipe per dish: from the global template cache when a dish was drafted before
 * (anywhere), otherwise in batches of 10 per model call, streamed dish by dish. Ingredient names are
 * snapped to the catalog so the same ingredient is one stock item and one price.
 */
@Injectable()
export class RecipeDraftHandler implements AiJobHandler {
  readonly kind = 'RECIPE_DRAFT' as const;
  private readonly model: string;
  private readonly fallbackModel: string | undefined;
  private readonly logger = new Logger(RecipeDraftHandler.name);

  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly repository: AiJobsRepository,
    private readonly catalog: IngredientCatalogService,
    private readonly templates: RecipeTemplateRepository,
    config: ConfigService,
  ) {
    this.model = config.get<string>('AI_MODEL_RECIPES') ?? 'gemini-3.5-flash-lite';
    this.fallbackModel = config.get<string>('AI_MODEL_RECIPES_FALLBACK');
  }

  async run(context: JobRunContext): Promise<JobOutcome> {
    const input = context.job.input as unknown as RecipeJobInput;
    const done = new Set<string>();
    for (const item of await this.repository.items(context.job.id)) {
      const draft = recipeDraftSchema.safeParse(item.data);
      if (draft.success) done.add(draft.data.dishRef);
    }
    const emit = async (draft: RecipeDraft): Promise<void> => {
      await context.emit({ page: null, confidence: draft.confidence, data: draft });
      done.add(draft.dishRef);
      await context.saveResult(context.job.result, done.size);
    };

    const pending: Dish[] = [];
    for (const dish of input.dishes) {
      if (done.has(dish.ref)) continue;
      if (context.signal.aborted) return { status: 'FAILED', errorCode: 'CANCELLED' };
      const cached = isShareable(dish)
        ? await this.templates.find(cacheKey(dish), input.portionStyle)
        : null;
      if (cached) {
        await emit({
          dishRef: dish.ref,
          dishName: dish.name,
          lines: cached.lines,
          note: null,
          noRecipeNeeded: cached.noRecipeNeeded,
          fromCache: true,
          confidence: 85,
        });
      } else {
        pending.push(dish);
      }
    }

    let unavailable = false;
    const ingredientNames = pending.length ? await this.catalog.canonicalNames() : [];
    for (const batch of toBatches(pending)) {
      if (context.signal.aborted || unavailable) break;
      for (let attempt = 1; ; attempt += 1) {
        // A resumed batch only asks for the dishes the interrupted stream didn't reach.
        const remaining = batch.filter((dish) => !done.has(dish.ref));
        if (!remaining.length) break;
        try {
          await this.draftBatch(
            context,
            input.portionStyle,
            remaining,
            ingredientNames,
            emit,
            done,
          );
          break;
        } catch (error) {
          if (context.signal.aborted) break;
          if (error instanceof AiStreamInterruptedError && attempt < AI_STREAM_RESUME_ATTEMPTS) {
            const left = batch.filter((dish) => !done.has(dish.ref)).length;
            this.logger.warn(
              `job=${context.job.id} recipe stream interrupted with ${left} dish(es) left in the batch; resuming (attempt ${attempt + 1})`,
            );
            await resumeDelay(attempt);
            continue;
          }
          this.logger.warn(`job=${context.job.id} recipe batch failed`, errorDiagnostics(error));
          if (error instanceof AiUnavailableError) unavailable = true;
          break;
        }
      }
      if (context.signal.aborted) break;
      // Dishes the model skipped get an empty draft the owner fills in by hand.
      for (const dish of batch) {
        if (done.has(dish.ref) || unavailable) continue;
        await emit({
          dishRef: dish.ref,
          dishName: dish.name,
          lines: [],
          note: "Couldn't draft this dish. Add its ingredients by hand.",
          noRecipeNeeded: false,
          fromCache: false,
          confidence: 0,
        });
      }
    }

    const drafted = input.dishes.filter((dish) => done.has(dish.ref)).length;
    if (drafted === input.dishes.length) return { status: 'SUCCEEDED', errorCode: null };
    if (drafted > 0) return { status: 'PARTIAL', errorCode: unavailable ? 'AI_UNAVAILABLE' : null };
    return { status: 'FAILED', errorCode: 'AI_UNAVAILABLE' };
  }

  private async draftBatch(
    context: JobRunContext,
    portionStyle: PortionStyle,
    batch: readonly Dish[],
    ingredientNames: readonly string[],
    emit: (draft: RecipeDraft) => Promise<void>,
    done: ReadonlySet<string>,
  ): Promise<void> {
    // The caller's refs are typed text, so the model only sees (and echoes) numbers made here.
    const byRef = new Map(batch.map((dish, index) => [String(index + 1), dish]));
    // One unusual dish can steer the whole answer, so then nothing from this call is shared.
    const shareable = batch.every(isShareable);
    const stream = new JsonArrayStream('recipes');
    for await (const chunk of this.provider.stream({
      task: 'recipes',
      model: this.model,
      fallbackModel: this.fallbackModel,
      system: recipeSystem(portionStyle, ingredientNames),
      prompt: recipePrompt(
        [...byRef].map(([ref, dish]) => ({
          ref,
          name: dish.name,
          category: dish.category,
          diet: dish.dietType,
        })),
      ),
      responseSchema: RECIPE_SCHEMA,
      temperature: 0.2,
      signal: context.signal,
    })) {
      if ('usage' in chunk) {
        await context.recordUsage(chunk.usage);
        continue;
      }
      for (const element of stream.push(chunk.text)) {
        const raw = element as Record<string, unknown>;
        const dish = typeof raw.ref === 'string' ? byRef.get(raw.ref) : undefined;
        if (!dish || done.has(dish.ref)) continue;
        const noRecipeNeeded = raw.noRecipeNeeded === true;
        const lines = noRecipeNeeded
          ? []
          : await this.catalog.canonicalizeLines(mapLines(raw.lines));
        const parsed = recipeDraftSchema.safeParse({
          dishRef: dish.ref,
          dishName: dish.name,
          lines: lines.slice(0, 30),
          note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 500) || null : null,
          noRecipeNeeded,
          fromCache: false,
          confidence: Math.max(0, Math.min(100, Math.round(Number(raw.confidence) || 50))),
        });
        if (!parsed.success) continue;
        await emit(parsed.data);
        // Only catalog ingredient names are shared, never the model's free text.
        if (
          shareable &&
          parsed.data.confidence >= CACHE_MIN_CONFIDENCE &&
          (noRecipeNeeded || parsed.data.lines.length)
        ) {
          const shared = catalogLines(parsed.data.lines, ingredientNames);
          if (shared) {
            await this.templates.save(cacheKey(dish), portionStyle, shared, this.model);
          }
        }
      }
    }
  }
}

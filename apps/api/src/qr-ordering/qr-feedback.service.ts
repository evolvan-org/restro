import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  defaultQrFeedbackForm,
  type OkResponse,
  qrFeedbackCriteriaSnapshotSchema,
  type QrFeedbackForm,
  type QrFeedbackFormResponse,
  qrFeedbackFormSchema,
  type QrFeedbackListQuery,
  type QrFeedbackListResponse,
  type QrFeedbackRequest,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { buildPageMeta } from '@rms/shared';

import { PrismaService } from '../common/database/prisma.service';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { GUEST_PAUSED_MESSAGE, hashGuestSecret } from './qr-guest.service';

const FEEDBACK_WINDOW_MS = 15 * 60_000;

@Injectable()
export class QrFeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimit: RateLimitService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private async findTable(token: string) {
    const table = await this.prisma.restaurantTable.findFirst({
      where: { qrToken: token, isActive: true, restaurant: { status: 'ACTIVE' } },
      select: {
        id: true,
        restaurantId: true,
        captainUserId: true,
        restaurant: { select: { qrFeedbackForm: true } },
      },
    });
    if (!table) throw new NotFoundException('This QR code isn’t working');
    return table;
  }

  private listCaptains(restaurantId: string) {
    return this.prisma.user.findMany({
      where: {
        restaurantId,
        status: 'ACTIVE',
        role: { permissions: { some: { permissionKey: Permission.TABLE_BE_CAPTAIN } } },
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async getGuestForm(token: string, ip: string): Promise<QrFeedbackFormResponse> {
    await this.rateLimit.consume('QR_FEEDBACK_WINDOW', `form:${ip}`, 60, FEEDBACK_WINDOW_MS);
    const table = await this.findTable(token);
    const form = qrFeedbackFormSchema.parse(
      table.restaurant.qrFeedbackForm ?? defaultQrFeedbackForm,
    );
    const captains = form.captainEnabled ? await this.listCaptains(table.restaurantId) : [];
    const assigned = captains.find(({ id }) => id === table.captainUserId);
    return {
      form,
      captains,
      defaultCaptainId: assigned?.id ?? null,
      defaultCaptainName: assigned?.name ?? null,
    };
  }

  async getStaffForm(restaurantId: string): Promise<QrFeedbackForm> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { qrFeedbackForm: true },
    });
    return qrFeedbackFormSchema.parse(restaurant.qrFeedbackForm ?? defaultQrFeedbackForm);
  }

  async saveForm(restaurantId: string, form: QrFeedbackForm): Promise<QrFeedbackForm> {
    await this.prisma.restaurant.update({
      where: { id: restaurantId },
      data: { qrFeedbackForm: form },
      select: { id: true },
    });
    return form;
  }

  async submit(
    token: string,
    ip: string,
    input: QrFeedbackRequest,
    secret?: string,
  ): Promise<OkResponse> {
    await this.rateLimit.consume('QR_FEEDBACK_WINDOW', `ip:${ip}`, 30, FEEDBACK_WINDOW_MS);
    const table = await this.findTable(token);
    await this.entitlements.assertActive(table.restaurantId, GUEST_PAUSED_MESSAGE);

    const key = { tableId: table.id, submissionId: input.submissionId };
    // A retry of the same submission succeeds without storing another response.
    if (
      await this.prisma.qrFeedback.findUnique({
        where: { tableId_submissionId: key },
        select: { id: true },
      })
    ) {
      return { ok: true };
    }
    await this.rateLimit.consume(
      'QR_FEEDBACK_WINDOW',
      `table:${table.id}:ip:${ip}`,
      5,
      FEEDBACK_WINDOW_MS,
    );
    const form = qrFeedbackFormSchema.parse(
      table.restaurant.qrFeedbackForm ?? defaultQrFeedbackForm,
    );
    const criterionById = new Map(
      form.criteria.filter(({ enabled }) => enabled).map((criterion) => [criterion.id, criterion]),
    );
    const scores = new Map((input.criteria ?? []).map(({ id, rating }) => [id, rating]));
    if (scores.size !== (input.criteria?.length ?? 0)) {
      throw new BadRequestException('Rating criteria cannot be submitted twice');
    }
    const criteria = Array.from(scores, ([id, rating]) => {
      const criterion = criterionById.get(id);
      if (!criterion)
        throw new BadRequestException('The feedback form has changed. Reload it and try again.');
      return { id, label: criterion.label, rating };
    });
    if (input.captainUserId || input.captainRating || input.captainNote) {
      if (!form.captainEnabled || !input.captainUserId || !input.captainRating) {
        throw new BadRequestException('Select and rate an available captain');
      }
      const captains = await this.listCaptains(table.restaurantId);
      if (!captains.some(({ id }) => id === input.captainUserId)) {
        throw new BadRequestException('Select an available captain');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const qrGuest = secret
        ? await tx.qrGuest.findFirst({
            where: {
              secretHash: hashGuestSecret(secret),
              restaurantId: table.restaurantId,
              session: { tableId: table.id },
            },
            select: { id: true, guestId: true, session: { select: { orderId: true } } },
          })
        : null;
      if (secret && !qrGuest) throw new UnauthorizedException('This visit could not be verified');
      if (!qrGuest && !input.identity)
        throw new BadRequestException('Enter your name and phone number');
      let guestId = qrGuest?.guestId;
      if (!guestId && input.identity) {
        const { name, phone } = input.identity;
        const phoneNumber = phone.replace(/[\s-]/g, '');
        const guest = await tx.guest.upsert({
          where: { restaurantId_phoneNumber: { restaurantId: table.restaurantId, phoneNumber } },
          create: { restaurantId: table.restaurantId, guestName: name, phoneNumber },
          update: { guestName: name },
          select: { id: true },
        });
        guestId = guest.id;
      }
      await tx.qrFeedback.createMany({
        data: [
          {
            ...key,
            restaurantId: table.restaurantId,
            guestId,
            qrGuestId: qrGuest?.id,
            orderId: qrGuest?.session.orderId,
            captainUserId: input.captainUserId,
            captainRating: input.captainRating,
            captainNote: form.captainNoteEnabled ? input.captainNote || null : null,
            criteria,
            rating: input.rating,
            comment: form.commentEnabled ? input.comment || null : null,
          },
        ],
        skipDuplicates: true,
      });
    });
    return { ok: true };
  }

  async list(restaurantId: string, query: QrFeedbackListQuery): Promise<QrFeedbackListResponse> {
    const { page, pageSize, rating, captainUserId, tableId, sectionId, from, to } = query;
    const where = {
      restaurantId,
      rating,
      captainUserId,
      tableId,
      table: sectionId ? { sectionId } : undefined,
      createdAt: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined },
    };
    const [rows, ratings, captains, tables] = await this.prisma.$transaction([
      this.prisma.qrFeedback.findMany({
        where,
        select: {
          id: true,
          rating: true,
          comment: true,
          criteria: true,
          captainRating: true,
          captainNote: true,
          captain: { select: { id: true, name: true } },
          guest: { select: { guestName: true, phoneNumber: true } },
          orderId: true,
          qrGuest: { select: { sessionId: true } },
          createdAt: true,
          table: { select: { tableNumber: true, section: { select: { name: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.qrFeedback.findMany({
        where,
        select: {
          rating: true,
          criteria: true,
          captainRating: true,
          captain: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.user.findMany({
        where: { restaurantId, qrFeedback: { some: { restaurantId } } },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.restaurantTable.findMany({
        where: { restaurantId },
        select: { id: true, tableNumber: true, section: { select: { id: true, name: true } } },
        orderBy: [{ section: { name: 'asc' } }, { tableNumber: 'asc' }],
      }),
    ]);
    const distribution = new Map<number, number>();
    let weightedTotal = 0;
    const criteriaTotals = new Map<string, RatingTotal>();
    const captainTotals = new Map<string, RatingTotal>();
    for (const row of ratings) {
      distribution.set(row.rating, (distribution.get(row.rating) ?? 0) + 1);
      weightedTotal += row.rating;
      for (const score of qrFeedbackCriteriaSnapshotSchema.parse(row.criteria)) {
        addRating(criteriaTotals, score.id, score.label, score.rating);
      }
      if (row.captain && row.captainRating !== null) {
        addRating(captainTotals, row.captain.id, row.captain.name, row.captainRating);
      }
    }
    return {
      options: {
        captains,
        tables: tables.map(({ tableNumber, ...table }) => ({ ...table, number: tableNumber })),
      },
      summary: {
        average: ratings.length ? weightedTotal / ratings.length : null,
        distribution: [5, 4, 3, 2, 1].map((score) => ({
          rating: score,
          count: distribution.get(score) ?? 0,
        })),
        criteria: averages(criteriaTotals),
        captains: averages(captainTotals).sort(
          (a, b) => b.average - a.average || b.count - a.count,
        ),
      },
      data: rows.map(({ table, createdAt, criteria, qrGuest, ...feedback }) => ({
        sessionId: qrGuest?.sessionId ?? null,
        criteria: qrFeedbackCriteriaSnapshotSchema.parse(criteria),
        ...feedback,
        tableNumber: table.tableNumber,
        section: table.section.name,
        createdAt: createdAt.toISOString(),
      })),
      meta: buildPageMeta(page, pageSize, ratings.length),
    };
  }
}

type RatingTotal = { label: string; sum: number; count: number };

function addRating(
  totals: Map<string, RatingTotal>,
  id: string,
  label: string,
  rating: number,
): void {
  const previous = totals.get(id);
  totals.set(id, { label, sum: (previous?.sum ?? 0) + rating, count: (previous?.count ?? 0) + 1 });
}

function averages(totals: Map<string, RatingTotal>) {
  return Array.from(totals, ([id, { label, sum, count }]) => ({
    id,
    label,
    average: sum / count,
    count,
  }));
}

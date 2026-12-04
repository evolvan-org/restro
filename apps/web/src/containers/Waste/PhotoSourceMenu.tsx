'use client';

import { Camera, ImageUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactElement, type ReactNode, useRef } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import useMediaQuery from '@/hooks/useMediaQuery';
import { setPendingWastePhoto } from '@/lib/waste-photo';

/**
 * True on phones and tablets (touch-first, no hover), where "Take picture" opens the camera.
 * Desktops and laptops get "Upload picture" only.
 */
export function useCanTakePicture(): boolean {
  return useMediaQuery('(hover: none) and (pointer: coarse)');
}

/**
 * "Take picture / Upload picture" menu for waste proof photos. The file picker is opened inside the
 * tap itself (browsers only open the camera from a user gesture); `capture="environment"` makes
 * mobile browsers go straight to the rear camera.
 */
export default function PhotoSourceMenu({
  onFile,
  trigger,
  align = 'end',
  side = 'bottom',
}: {
  onFile: (file: File) => void;
  /** The menu button, e.g. `<Button>Log waste</Button>`; it receives the trigger props. */
  trigger: ReactElement;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'bottom';
}): ReactElement {
  const canTakePicture = useCanTakePicture();
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);

  const picked = (input: HTMLInputElement | null) => {
    const file = input?.files?.[0];
    if (input) input.value = '';
    if (file) onFile(file);
  };

  return (
    <>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => picked(event.currentTarget)}
      />
      <input
        ref={upload}
        type="file"
        accept="image/*,.heic,.heif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => picked(event.currentTarget)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent align={align} side={side} className="w-56">
          {canTakePicture && (
            <DropdownMenuItem
              nativeButton
              render={<button type="button" />}
              className="h-11 w-full"
              onClick={() => camera.current?.click()}
            >
              <Camera aria-hidden />
              Take picture
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            nativeButton
            render={<button type="button" />}
            className="h-11 w-full"
            onClick={() => upload.current?.click()}
          >
            <ImageUp aria-hidden />
            Upload picture
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** "Log waste" everywhere outside the flow: pick the photo first, then continue at /waste/new. */
export function LogWasteButton({
  className,
  size,
  children,
}: {
  className?: string;
  size?: 'default' | 'lg';
  children?: ReactNode;
}): ReactElement {
  const router = useRouter();
  return (
    <PhotoSourceMenu
      onFile={(file) => {
        setPendingWastePhoto(file);
        router.push('/waste/new');
      }}
      trigger={
        <Button size={size} className={className}>
          <Camera aria-hidden />
          {children ?? 'Log waste'}
        </Button>
      }
    />
  );
}

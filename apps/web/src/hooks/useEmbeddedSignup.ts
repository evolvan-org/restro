'use client';

import type { ConnectWhatsAppRequest, WhatsAppSettings } from '@rms/api-contract';
import { useCallback, useEffect, useRef, useState } from 'react';

type SignupConfig = NonNullable<WhatsAppSettings['signup']>;
type NumberType = ConnectWhatsAppRequest['numberType'];

type FacebookSdk = {
  init: (options: {
    appId: string;
    autoLogAppEvents: boolean;
    xfbml: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: { authResponse?: { code?: string } | null; status?: string }) => void,
    options: Record<string, unknown>,
  ) => void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

/** What Meta posts to the page from the signup popup (sessionInfoVersion 3). */
type SignupMessage =
  | {
      type: 'WA_EMBEDDED_SIGNUP';
      event: 'FINISH' | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' | 'FINISH_ONLY_WABA';
      data: { phone_number_id?: string; waba_id?: string };
    }
  | { type: 'WA_EMBEDDED_SIGNUP'; event: 'CANCEL'; data: { current_step?: string } }
  | { type: 'WA_EMBEDDED_SIGNUP'; event: 'ERROR'; data: { error_message?: string } };

export type EmbeddedSignupResult =
  | { status: 'ready'; request: ConnectWhatsAppRequest }
  | { status: 'cancelled'; step: string | null }
  | { status: 'error'; message: string };

const SDK_ID = 'facebook-jssdk';
let sdkPromise: Promise<FacebookSdk> | null = null;

/** Loads Facebook's JS SDK once per page and initialises it for Restro's Meta app. */
function loadSdk(config: SignupConfig): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  sdkPromise ??= new Promise<FacebookSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      if (!window.FB) return reject(new Error('Facebook SDK failed to start'));
      window.FB.init({
        appId: config.appId,
        autoLogAppEvents: true,
        xfbml: false,
        version: config.apiVersion,
      });
      resolve(window.FB);
    };
    if (document.getElementById(SDK_ID)) return;
    const script = document.createElement('script');
    script.id = SDK_ID;
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => {
      sdkPromise = null;
      script.remove();
      reject(
        new Error("Couldn't load Facebook. Check your connection or ad blocker and try again."),
      );
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

function isFacebookOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === 'facebook.com' || host.endsWith('.facebook.com');
  } catch {
    return false;
  }
}

/**
 * Opens Meta's WhatsApp Embedded Signup popup. Meta reports the result in two parts: FB.login's
 * callback carries the auth code, and a window message carries the WABA and phone-number IDs
 * (or where the owner cancelled). `start` resolves once both have arrived, or a few seconds
 * after the code if no message comes. Missing IDs are left for the server to look up.
 */
export function useEmbeddedSignup(config: SignupConfig | null) {
  const [isOpen, setIsOpen] = useState(false);
  const session = useRef<{
    code?: string | null;
    message?: SignupMessage;
    done?: () => void;
  } | null>(null);

  useEffect(() => {
    if (config) void loadSdk(config).catch(() => undefined);
  }, [config]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFacebookOrigin(event.origin) || !session.current) return;
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if ((data as { type?: string } | null)?.type !== 'WA_EMBEDDED_SIGNUP') return;
      session.current.message = data as SignupMessage;
      session.current.done?.();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const start = useCallback(
    async (numberType: NumberType): Promise<EmbeddedSignupResult> => {
      if (!config) return { status: 'error', message: 'WhatsApp sign-up is not set up yet.' };
      let fb: FacebookSdk;
      try {
        fb = await loadSdk(config);
      } catch (error) {
        return { status: 'error', message: error instanceof Error ? error.message : String(error) };
      }

      setIsOpen(true);
      const current: NonNullable<typeof session.current> = {};
      session.current = current;
      try {
        await new Promise<void>((resolve) => {
          // Settle once the login callback has run and, if it brought a code, the message too.
          current.done = () => {
            if (current.code === undefined) return;
            if (current.code && !current.message) return;
            resolve();
          };
          fb.login(
            (response) => {
              current.code = response.authResponse?.code ?? null;
              // Give a late FINISH message a moment to arrive after the popup closes.
              if (current.code && !current.message) setTimeout(() => resolve(), 3000);
              current.done?.();
            },
            {
              config_id: config.configId,
              response_type: 'code',
              override_default_response_type: true,
              extras: {
                setup: {},
                sessionInfoVersion: '3',
                ...(numberType === 'APP_COEXISTENCE' && {
                  featureType: 'whatsapp_business_app_onboarding',
                }),
              },
            },
          );
        });
      } finally {
        setIsOpen(false);
        session.current = null;
      }

      const { code, message } = current;
      // Redacted trace of what Meta sent, for support: never the code or the IDs themselves.
      console.info('[WhatsApp signup] Meta reported', {
        gotCode: !!code,
        event: message?.event ?? null,
        hasWabaId: !!(message && 'waba_id' in message.data && message.data.waba_id),
        hasPhoneNumberId: !!(
          message &&
          'phone_number_id' in message.data &&
          message.data.phone_number_id
        ),
        step: message?.event === 'CANCEL' ? (message.data.current_step ?? null) : null,
      });
      if (message?.event === 'ERROR') {
        return {
          status: 'error',
          message: message.data.error_message ?? 'Meta reported an error.',
        };
      }
      if (message?.event === 'CANCEL' || !code) {
        return {
          status: 'cancelled',
          step: message?.event === 'CANCEL' ? (message.data.current_step ?? null) : null,
        };
      }
      // Coexistence reports only the WABA, and sometimes no message arrives at all. The server
      // then finds what the owner shared from the access token, so send whatever Meta gave us.
      const wabaId = message && 'waba_id' in message.data ? message.data.waba_id : undefined;
      const phoneNumberId =
        message && 'phone_number_id' in message.data ? message.data.phone_number_id : undefined;
      return {
        status: 'ready',
        request: {
          code,
          numberType,
          ...(wabaId && { wabaId }),
          ...(phoneNumberId && { phoneNumberId }),
        },
      };
    },
    [config],
  );

  return { start, isOpen, isAvailable: config !== null };
}

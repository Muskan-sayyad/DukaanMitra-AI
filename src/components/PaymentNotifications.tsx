import React from 'react';
import { CheckCircle2, Coins, Volume2, X } from 'lucide-react';
import { formatINR } from '../store/calculations';
import { useShop } from '../store/ShopContext';

export const PaymentNotifications: React.FC = () => {
  const {
    paymentNotifications,
    dismissPaymentNotification,
    replayPaymentNotification,
    voiceFeedbackEnabled,
  } = useShop();

  if (paymentNotifications.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-16 z-40 flex flex-col gap-2.5 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:top-auto sm:w-full sm:max-w-sm"
    >
      {paymentNotifications.map((alert) => {
        const isPartial = alert.kind === 'partial';
        return (
          <div
            key={alert.id}
            role="status"
            className={`pointer-events-auto rounded-2xl border bg-white p-4 shadow-lg transition ${
              isPartial
                ? 'border-amber-200 ring-1 ring-amber-100'
                : 'border-emerald-200 ring-1 ring-emerald-100'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  isPartial
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-[#e6f2ef] text-[#0f5f51]'
                }`}
              >
                {isPartial ? (
                  <Coins className="h-5 w-5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                      isPartial
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-[#e6f2ef] text-[#0b4a3f]'
                    }`}
                  >
                    {alert.displayTitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => dismissPaymentNotification(alert.id)}
                    className="cursor-pointer rounded-lg p-1 text-[#5a6761] hover:bg-[#f1efe8]"
                    aria-label="Dismiss notification"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-1.5 text-sm font-semibold leading-snug text-[#18221e]">
                  {alert.displayMessage}
                </p>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#5a6761]">
                  <span>
                    Paid {formatINR(alert.paymentAmount)} • Remaining{' '}
                    <strong className={isPartial ? 'text-[#c2410c]' : 'text-[#0f5f51]'}>
                      {formatINR(alert.remainingBalance)}
                    </strong>
                    {alert.paymentMode ? ` • ${alert.paymentMode.toUpperCase()}` : ''}
                  </span>
                  {voiceFeedbackEnabled && (
                    <button
                      type="button"
                      onClick={() => replayPaymentNotification(alert)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#f6f5f0] px-2 py-1 text-[11px] font-bold text-[#0b4a3f] hover:bg-[#e6f2ef]"
                    >
                      <Volume2 className="h-3 w-3" />
                      Replay
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

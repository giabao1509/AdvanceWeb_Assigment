import { ApplicationRef, ErrorHandler } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { ORDER_CONTEXT, OrderComponent, OrderContext } from './app/order.component';

export const contractVersion = 1;

export async function mount(element: HTMLElement, context: OrderContext = {}) {
  if (typeof (window as unknown as { Zone?: unknown }).Zone === 'undefined') {
    await import('zone.js');
  }

  let appRef: ApplicationRef | null = null;
  let hostEl: HTMLElement | null = null;
  let unmounted = false;

  try {
    appRef = await createApplication({
      providers: [
        {
          provide: ErrorHandler,
          useValue: {
            handleError(err: unknown) {
              context.onError?.(err);
            },
          },
        },
        {
          provide: ORDER_CONTEXT,
          useValue: context,
        },
      ],
    });

    hostEl = document.createElement('shoplite-order-root');
    element.appendChild(hostEl);
    appRef.bootstrap(OrderComponent, hostEl);
  } catch (err) {
    if (appRef) {
      try {
        appRef.destroy();
      } catch (_) {}
    }
    if (hostEl && hostEl.parentNode === element) {
      hostEl.remove();
    }
    element.innerHTML = '';
    throw err;
  }

  return () => {
    if (unmounted) return;
    unmounted = true;
    if (appRef) {
      appRef.destroy();
      appRef = null;
    }
    if (hostEl && hostEl.parentNode) {
      hostEl.remove();
      hostEl = null;
    }
  };
}

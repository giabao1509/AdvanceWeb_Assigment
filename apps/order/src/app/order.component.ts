import { CommonModule } from '@angular/common';
import {
  Component,
  Inject,
  InjectionToken,
  OnInit,
  Optional,
  ViewEncapsulation,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TITLE_COLOR, VERSION } from '../config';

export interface OrderContext {
  navigate?: (path: string) => void;
  onError?: (error: unknown) => void;
}

export const ORDER_CONTEXT = new InjectionToken<OrderContext>('ORDER_CONTEXT');

interface CartItem {
  id: number;
  name: string;
  price: number;
  quantity: number;
}

const CART_KEY = 'shoplite-cart';

@Component({
  selector: 'shoplite-order-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  encapsulation: ViewEncapsulation.ShadowDom,
  template: `
    <div class="panel">
      <div class="header">
        <h1 class="title" [style.color]="titleColor">Thanh toán (COD)</h1>
        <span class="badge">Order | Angular | {{ version }}</span>
      </div>

      <div *ngIf="orderSuccess" class="success">
        <h2>Đặt hàng thành công!</h2>
        <p>Cảm ơn bạn đã đặt hàng tại ShopLite. Giỏ hàng đã được xóa.</p>
        <button type="button" class="btn" (click)="goToProducts()">
          Tiếp tục mua sắm
        </button>
      </div>

      <div *ngIf="!orderSuccess && items.length === 0" class="empty">
        <p>Giỏ hàng trống. Vui lòng thêm sản phẩm trước khi thanh toán.</p>
        <button type="button" class="btn" (click)="goToProducts()">
          Quay lại sản phẩm
        </button>
      </div>

      <div *ngIf="!orderSuccess && items.length > 0">
        <div class="summary">
          <p>
            Số mặt hàng: <strong>{{ items.length }}</strong> &middot; Tổng tiền:
            <strong>{{ formatVnd(totalAmount) }}</strong>
          </p>
        </div>

        <form class="form" (ngSubmit)="submitOrder()">
          <div class="field">
            <label for="shoplite-customer-name">Họ và tên</label>
            <input
              id="shoplite-customer-name"
              name="customerName"
              type="text"
              [(ngModel)]="customerName"
              placeholder="Nhập họ tên người nhận"
              required
            />
          </div>

          <div class="field">
            <label for="shoplite-customer-address">Địa chỉ giao hàng</label>
            <textarea
              id="shoplite-customer-address"
              name="customerAddress"
              rows="3"
              [(ngModel)]="customerAddress"
              placeholder="Nhập địa chỉ giao hàng"
              required
            ></textarea>
          </div>

          <p *ngIf="validationError" class="error">{{ validationError }}</p>

          <button type="submit" class="btn">
            Xác nhận đặt hàng (COD)
          </button>
        </form>
      </div>
    </div>
  `,
  styles: [
    `
      *,
      *::before,
      *::after {
        box-sizing: border-box;
      }

      .panel {
        background: var(--sl-bg-surface, #ffffff);
        border: 1px solid var(--sl-border-color, #e5e7eb);
        border-radius: var(--sl-radius-lg, 8px);
        padding: var(--sl-space-panel, 20px);
      }

      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 16px;
      }

      .title {
        margin: 0;
        font-size: 1.5rem;
      }

      .badge {
        background: var(--sl-color-danger-bg, #fef2f2);
        color: var(--sl-color-danger-text, #991b1b);
        border: 1px solid var(--sl-color-danger-border, #fecaca);
        padding: 4px 10px;
        border-radius: var(--sl-radius-pill, 999px);
        font-size: 0.85rem;
        font-weight: 600;
      }

      .summary {
        background: var(--sl-bg-subtle, #f9fafb);
        border: 1px solid var(--sl-border-color, #e5e7eb);
        border-radius: var(--sl-radius-md, 6px);
        padding: 12px 14px;
        margin-bottom: 16px;
      }

      .summary p {
        margin: 0;
      }

      .form {
        display: flex;
        flex-direction: column;
        gap: 14px;
        max-width: 480px;
      }

      .field {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .field label {
        font-size: 0.9rem;
        font-weight: 600;
        color: var(--sl-text-secondary, #374151);
      }

      .field input,
      .field textarea {
        padding: 8px 10px;
        border: 1px solid var(--sl-border-input, #d1d5db);
        border-radius: var(--sl-radius-md, 6px);
        font-size: 0.95rem;
        font-family: inherit;
      }

      .error {
        margin: 0;
        color: var(--sl-color-danger-hover, #b91c1c);
        font-size: 0.9rem;
      }

      .success {
        background: var(--sl-color-success-bg, #ecfdf5);
        border: 1px solid var(--sl-color-success-border, #a7f3d0);
        color: var(--sl-color-success-text, #065f46);
        border-radius: var(--sl-radius-md, 6px);
        padding: 16px;
      }

      .success h2 {
        margin: 0 0 8px;
        font-size: 1.2rem;
      }

      .empty {
        padding: 24px 0;
        text-align: center;
        color: var(--sl-text-muted, #4b5563);
      }

      .btn {
        align-self: flex-start;
        background: var(--sl-color-danger, #dc2626);
        color: #ffffff;
        border: none;
        padding: 9px 16px;
        border-radius: var(--sl-radius-md, 6px);
        cursor: pointer;
        font-size: 0.95rem;
      }

      .btn:hover {
        background: var(--sl-color-danger-hover, #b91c1c);
      }
    `,
  ],
})
export class OrderComponent implements OnInit {
  version = VERSION;
  titleColor = TITLE_COLOR;
  items: CartItem[] = [];
  customerName = '';
  customerAddress = '';
  validationError = '';
  orderSuccess = false;

  constructor(@Optional() @Inject(ORDER_CONTEXT) private context?: OrderContext) {}

  ngOnInit(): void {
    this.loadCart();
  }

  get totalAmount(): number {
    return this.items.reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
      0
    );
  }

  loadCart(): void {
    try {
      const raw = localStorage.getItem(CART_KEY);
      if (!raw) {
        this.items = [];
        return;
      }
      const parsed = JSON.parse(raw);
      this.items = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      this.items = [];
    }
  }

  formatVnd(amount: number): string {
    return `${Number(amount).toLocaleString('vi-VN')} đ`;
  }

  submitOrder(): void {
    if (this.items.length === 0) {
      this.validationError = 'Giỏ hàng đang trống.';
      return;
    }
    if (!this.customerName.trim() || !this.customerAddress.trim()) {
      this.validationError = 'Vui lòng nhập đầy đủ họ tên và địa chỉ.';
      return;
    }

    this.validationError = '';
    localStorage.removeItem(CART_KEY);
    this.items = [];
    this.customerName = '';
    this.customerAddress = '';
    this.orderSuccess = true;
  }

  goToProducts(): void {
    this.context?.navigate?.('/products');
  }
}

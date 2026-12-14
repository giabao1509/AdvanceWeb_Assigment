<template>
  <div class="panel">
    <div class="header">
      <h1 class="title" :style="{ color: titleColor }">Giỏ hàng</h1>
      <span class="badge">Cart | Vue | {{ version }}</span>
    </div>

    <div v-if="items.length === 0" class="empty">
      <p>Giỏ hàng hiện đang trống.</p>
      <button type="button" class="btn" @click="goToProducts">
        Chọn sản phẩm
      </button>
    </div>

    <div v-else>
      <table class="table">
        <thead>
          <tr>
            <th>Sản phẩm</th>
            <th>Đơn giá</th>
            <th>Số lượng</th>
            <th>Thành tiền</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>{{ item.name }}</td>
            <td>{{ formatVnd(item.price) }}</td>
            <td>{{ item.quantity }}</td>
            <td>{{ formatVnd(item.price * item.quantity) }}</td>
          </tr>
        </tbody>
      </table>

      <div class="footer">
        <div class="total">
          Tổng tiền: <strong>{{ formatVnd(totalAmount) }}</strong>
        </div>
        <button type="button" class="btn" @click="goToCheckout">
          Thanh toán
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { TITLE_COLOR, VERSION } from './config';

const CART_KEY = 'shoplite-cart';

export default {
  name: 'CartApp',
  props: {
    navigate: {
      type: Function,
      default: null,
    },
  },
  data() {
    return {
      version: VERSION,
      titleColor: TITLE_COLOR,
      items: [],
    };
  },
  computed: {
    totalAmount() {
      return this.items.reduce(
        (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0),
        0
      );
    },
  },
  mounted() {
    this.loadCart();
  },
  methods: {
    loadCart() {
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
    },
    formatVnd(amount) {
      return `${Number(amount).toLocaleString('vi-VN')} đ`;
    },
    goToProducts() {
      if (this.navigate) this.navigate('/products');
    },
    goToCheckout() {
      if (this.navigate) this.navigate('/checkout');
    },
  },
};
</script>

<style>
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
  background: #f0fdf4;
  color: #166534;
  border: 1px solid #bbf7d0;
  padding: 4px 10px;
  border-radius: var(--sl-radius-pill, 999px);
  font-size: 0.85rem;
  font-weight: 600;
}

.empty {
  padding: 24px 0;
  text-align: center;
  color: var(--sl-text-muted, #4b5563);
}

.table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 16px;
}

.table th,
.table td {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--sl-border-color, #e5e7eb);
}

.table th {
  background: var(--sl-bg-subtle, #f9fafb);
  font-size: 0.9rem;
  color: var(--sl-text-secondary, #374151);
}

.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 8px;
}

.total {
  font-size: 1.1rem;
}

.btn {
  background: var(--sl-color-success, #059669);
  color: #ffffff;
  border: none;
  padding: 8px 16px;
  border-radius: var(--sl-radius-md, 6px);
  cursor: pointer;
  font-size: 0.95rem;
}

.btn:hover {
  background: var(--sl-color-success-hover, #047857);
}
</style>

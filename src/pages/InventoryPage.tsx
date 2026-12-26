import React, { useMemo, useState } from 'react';
import { AlertTriangle, Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import { formatINR, getProductMarginPct, getProductMarginRs } from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { Product, ProductUnit } from '../types/domain';

const UNITS: ProductUnit[] = ['kg', 'g', 'L', 'ml', 'packet', 'piece', 'bottle', 'box', 'dozen'];

interface ProductFormState {
  name: string;
  aliasesText: string;
  category: string;
  unit: ProductUnit;
  costPrice: string;
  sellingPrice: string;
  stock: string;
  lowStockThreshold: string;
  unitsSold30d: string;
}

const EMPTY_FORM: ProductFormState = {
  name: '',
  aliasesText: '',
  category: 'Grains & Staples',
  unit: 'kg',
  costPrice: '',
  sellingPrice: '',
  stock: '',
  lowStockThreshold: '10',
  unitsSold30d: '0',
};

export const InventoryPage: React.FC = () => {
  const { state, addProduct, updateProduct, deleteProduct } = useShop();
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [showLowOnly, setShowLowOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(state.products.map((p) => p.category)))],
    [state.products],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.products.filter((p) => {
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (showLowOnly && p.stock > p.lowStockThreshold) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [state.products, query, categoryFilter, showLowOnly]);

  const inventoryCostValue = state.products.reduce((s, p) => s + p.costPrice * p.stock, 0);
  const potentialProfit = state.products.reduce(
    (s, p) => s + (p.sellingPrice - p.costPrice) * p.stock,
    0,
  );
  const lowCount = state.products.filter((p) => p.stock <= p.lowStockThreshold).length;

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (product: Product) => {
    setEditing(product);
    setForm({
      name: product.name,
      aliasesText: product.aliases.join(', '),
      category: product.category,
      unit: product.unit,
      costPrice: String(product.costPrice),
      sellingPrice: String(product.sellingPrice),
      stock: String(product.stock),
      lowStockThreshold: String(product.lowStockThreshold),
      unitsSold30d: String(product.unitsSold30d),
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cost = Number(form.costPrice);
    const sell = Number(form.sellingPrice);
    const stock = Number(form.stock);
    const threshold = Number(form.lowStockThreshold);
    const sold = Number(form.unitsSold30d);

    if (!form.name.trim()) return setFormError('Product name is required.');
    if (!Number.isFinite(cost) || cost < 0) return setFormError('Enter a valid cost price.');
    if (!Number.isFinite(sell) || sell <= 0) return setFormError('Enter a valid selling price.');
    if (!Number.isFinite(stock) || stock < 0) return setFormError('Enter a valid stock quantity.');

    const aliases = form.aliasesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      name: form.name.trim(),
      aliases,
      category: form.category.trim() || 'General',
      unit: form.unit,
      costPrice: cost,
      sellingPrice: sell,
      stock,
      lowStockThreshold: Number.isFinite(threshold) ? threshold : 5,
      unitsSold30d: Number.isFinite(sold) ? sold : 0,
    };

    if (editing) {
      updateProduct({ ...payload, id: editing.id });
    } else {
      addProduct(payload);
    }
    setModalOpen(false);
  };

  const previewMarginRs = Number(form.sellingPrice) - Number(form.costPrice);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
            Inventory &amp; Margins
          </h1>
          <p className="text-sm text-[#5a6761]">
            Track cost price, selling price, profit margin, and multilingual voice aliases.
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0f5f51] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#0b4a3f]"
        >
          <Plus className="h-4 w-4" />
          Add Product
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="text-xs font-semibold uppercase text-[#5a6761]">Stock Cost Value</div>
          <div className="mt-1 text-xl font-extrabold text-[#18221e]">
            {formatINR(inventoryCostValue)}
          </div>
          <div className="text-xs text-[#5a6761]">{state.products.length} products tracked</div>
        </div>
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-4">
          <div className="text-xs font-semibold uppercase text-[#5a6761]">Potential Stock Profit</div>
          <div className="mt-1 text-xl font-extrabold text-[#0f5f51]">
            {formatINR(potentialProfit)}
          </div>
          <div className="text-xs text-[#5a6761]">At current selling prices</div>
        </div>
        <button
          type="button"
          onClick={() => setShowLowOnly((v) => !v)}
          className={`cursor-pointer rounded-2xl border p-4 text-left transition ${
            showLowOnly
              ? 'border-amber-400 bg-amber-50'
              : 'border-[#e4e1d8] bg-white hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-amber-800">
            <span>Low Stock Alerts</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="mt-1 text-xl font-extrabold text-amber-900">{lowCount}</div>
          <div className="text-xs text-amber-700">
            {showLowOnly ? 'Showing low stock only (tap to clear)' : 'Tap to filter low stock'}
          </div>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#e4e1d8] bg-white p-3.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8782]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search in English, Hindi, or Telugu (e.g. rice, चावल, బియ్యం)..."
            className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0f5f51]"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-[#e4e1d8] bg-[#faf9f5] px-3 py-2 text-sm font-medium outline-none focus:border-[#0f5f51]"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      {/* Product Table */}
      <div className="overflow-hidden rounded-2xl border border-[#e4e1d8] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-sm">
            <thead className="bg-[#faf9f5] text-[11px] font-bold uppercase tracking-wide text-[#5a6761]">
              <tr>
                <th className="px-4 py-3">Product &amp; Voice Aliases</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Cost</th>
                <th className="px-4 py-3 text-right">Selling</th>
                <th className="px-4 py-3 text-right">Margin</th>
                <th className="px-4 py-3 text-right">Stock</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f1efe8]">
              {filtered.map((p) => {
                const marginRs = getProductMarginRs(p);
                const marginPct = getProductMarginPct(p);
                const isLow = p.stock <= p.lowStockThreshold;
                return (
                  <tr key={p.id} className="hover:bg-[#faf9f5]">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#18221e]">{p.name}</div>
                      {p.aliases.length > 0 && (
                        <div className="mt-0.5 max-w-xs truncate text-[11px] text-[#5a6761]">
                          {p.aliases.join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-[#5a6761]">{p.category}</td>
                    <td className="px-4 py-3 text-right text-[#5a6761]">
                      {formatINR(p.costPrice)}/{p.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-[#18221e]">
                      {formatINR(p.sellingPrice)}/{p.unit}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          marginPct >= 20
                            ? 'bg-[#e6f2ef] text-[#0b4a3f]'
                            : marginPct >= 10
                              ? 'bg-sky-50 text-sky-800'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {formatINR(marginRs)} ({marginPct}%)
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`font-bold ${isLow ? 'text-[#ea580c]' : 'text-[#18221e]'}`}
                      >
                        {p.stock} {p.unit}
                      </span>
                      {isLow && (
                        <div className="text-[10px] font-bold uppercase text-[#ea580c]">
                          Low Stock
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="cursor-pointer rounded-lg p-1.5 text-[#5a6761] hover:bg-[#e6f2ef] hover:text-[#0f5f51]"
                          title="Edit product"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(`Delete "${p.name}" from inventory?`)) {
                              deleteProduct(p.id);
                            }
                          }}
                          className="cursor-pointer rounded-lg p-1.5 text-[#5a6761] hover:bg-rose-50 hover:text-rose-600"
                          title="Delete product"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#5a6761]">
                    No products match your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#18221e]">
                {editing ? 'Edit Product' : 'Add New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded-full p-1.5 text-[#5a6761] hover:bg-[#f1efe8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {formError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {formError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">Product Name *</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Basmati Rice"
                  className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Category</label>
                  <input
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Unit</label>
                  <select
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value as ProductUnit })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">
                    Cost Price (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.costPrice}
                    onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">
                    Selling Price (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.sellingPrice}
                    onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
              </div>

              {Number.isFinite(previewMarginRs) && form.sellingPrice && (
                <div className="rounded-xl bg-[#e6f2ef] px-3 py-2 text-xs font-semibold text-[#0b4a3f]">
                  Live Margin: {formatINR(previewMarginRs)} per {form.unit} (
                  {Number(form.sellingPrice) > 0
                    ? Math.round((previewMarginRs / Number(form.sellingPrice)) * 100)
                    : 0}
                  %)
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Stock *</label>
                  <input
                    type="number"
                    step="0.1"
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Low Alert</label>
                  <input
                    type="number"
                    step="0.1"
                    value={form.lowStockThreshold}
                    onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Sold (30d)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={form.unitsSold30d}
                    onChange={(e) => setForm({ ...form, unitsSold30d: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">
                  Voice Aliases (comma separated — Telugu, Hindi, English)
                </label>
                <input
                  value={form.aliasesText}
                  onChange={(e) => setForm({ ...form, aliasesText: e.target.value })}
                  placeholder="e.g. biyyam, బియ్యం, chawal, चावल"
                  className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="cursor-pointer rounded-xl border border-[#e4e1d8] px-4 py-2 text-sm font-semibold text-[#5a6761] hover:bg-[#f6f5f0]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="cursor-pointer rounded-xl bg-[#0f5f51] px-5 py-2 text-sm font-bold text-white hover:bg-[#0b4a3f]"
                >
                  {editing ? 'Save Changes' : 'Add Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

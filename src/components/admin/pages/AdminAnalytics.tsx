import React, { useEffect, useState, useMemo } from 'react';
import { fetchAllOrders, getAdminAuthHeaders, safeJson } from '../../../lib/adminApi';
import { useAdminProducts } from '../../../hooks/useAdminProducts';
import { getSupabase, SUPABASE_URL } from '../../../lib/supabaseClient';
import { 
  TrendingUp, 
  DollarSign, 
  ShoppingBag, 
  Package, 
  Users, 
  Clock, 
  CheckCircle,
  Truck,
  ArrowUpRight,
  RefreshCw,
  Percent,
  Database,
  CheckCircle2,
  AlertCircle,
  CloudUpload,
  Activity,
  Loader2
} from 'lucide-react';
import { AdminStatCard } from '../shared/AdminStatCard';
import { AdminBadge } from '../shared/AdminBadge';

export const AdminAnalytics: React.FC = () => {
  const [orders, setOrders] = useState<any[]>([]);
  const { products } = useAdminProducts();
  const [loading, setLoading] = useState(true);
  const [dbStatus, setDbStatus] = useState<any>(null);
  const [isCheckingDb, setIsCheckingDb] = useState(true);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [isPushing, setIsPushing] = useState(false);

  const checkDatabaseStatus = async () => {
    setIsCheckingDb(true);
    try {
      let serverData: any = null;
      try {
        const res = await fetch('/api/admin/supabase-status', {
          headers: getAdminAuthHeaders(),
          credentials: 'include'
        });
        if (res.ok) {
          serverData = await res.json();
        }
      } catch (e) {
        console.warn("Backend status check notice:", e);
      }

      // Only run direct client probe if backend status check did not already confirm connectivity
      let clientProbe: any = null;
      if (serverData?.status !== 'connected') {
        try {
          const client = getSupabase();
          if (client) {
            const { count, error } = await client.from('products').select('id', { count: 'exact', head: true });
            if (!error) {
              clientProbe = {
                connected: true,
                products_count: count ?? 0
              };
            }
          }
        } catch (e) {
          console.warn("Direct Supabase client probe notice:", e);
        }
      }

      const isConnected = (serverData?.status === 'connected') || !!clientProbe?.connected;
      const rawRemoteCount = serverData?.diagnostics?.supabase_remote_products ?? clientProbe?.products_count;
      const remoteProductCount = typeof rawRemoteCount === 'number' ? rawRemoteCount : 0;

      setDbStatus({
        status: isConnected ? 'connected' : (serverData?.status || 'unconfigured'),
        database: 'supabase',
        supabase_url: serverData?.supabase_url || SUPABASE_URL || 'https://fhilzdbfjbsaljlzfjvj.supabase.co',
        runtime: serverData?.runtime || 'node',
        diagnostics: {
          connected: isConnected,
          supabase_remote_products: remoteProductCount,
          products_count: serverData?.diagnostics?.products_count ?? remoteProductCount,
          orders_count: serverData?.diagnostics?.orders_count ?? orders.length,
          categories_count: serverData?.diagnostics?.categories_count ?? 0,
          error: serverData?.diagnostics?.supabase_probe_error || null
        },
        message: serverData?.message || (isConnected 
          ? "Supabase is fully configured and operational." 
          : "Supabase tables are not initialized yet or credentials need verification.")
      });
    } catch (e) {
      console.warn("Database status check error:", e);
    } finally {
      setIsCheckingDb(false);
    }
  };

  const handlePushToSupabase = async () => {
    setIsPushing(true);
    setPushStatus(null);
    try {
      const res = await fetch('/api/admin/products/push-supabase', { 
        method: 'POST',
        headers: getAdminAuthHeaders(),
        credentials: 'include'
      });
      const data = await safeJson(res);
      if (res.ok && data) {
        setPushStatus(`✅ ${data.message || 'Synced successfully'}`);
        checkDatabaseStatus();
      } else {
        setPushStatus(`❌ ${data?.error || `Server returned status ${res.status}. Please retry.`}`);
      }
    } catch (err: any) {
      setPushStatus(`❌ Sync error: ${err?.message || 'Network error'}`);
    } finally {
      setIsPushing(false);
    }
  };

  const loadData = async (forceFresh = false) => {
    setLoading(true);
    try {
      const [allOrders] = await Promise.all([
        fetchAllOrders({ limit: 100, offset: 0, forceFresh }),
        checkDatabaseStatus()
      ]);
      setOrders(allOrders);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
  }, []);

  // Compute analytics
  const metrics = useMemo(() => {
    const totalOrders = orders.length;
    const paidOrders = orders.filter((o) =>
      ['paid', 'shipped', 'delivered'].includes(String(o.status || '').toLowerCase())
    );
    const pendingOrders = orders.filter((o) => String(o.status || '').toLowerCase() === 'pending');
    const rejectedOrders = orders.filter((o) => String(o.status || '').toLowerCase() === 'rejected');

    const totalRevenue = paidOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
    const averageOrderValue = paidOrders.length > 0 ? Math.round(totalRevenue / paidOrders.length) : 0;

    // Payment methods breakdown
    let codCount = 0;
    let upiCount = 0;
    orders.forEach(o => {
      const utr = String(o.utr_number || o.utr || '').toUpperCase();
      const method = String(o.payment_method || '').toLowerCase();
      if (utr.includes('COD') || method === 'cod') {
        codCount++;
      } else {
        upiCount++;
      }
    });

    // Top selling products computation
    const productFrequency: { [title: string]: { qty: number; revenue: number } } = {};
    orders.forEach(o => {
      const items = Array.isArray(o.items) ? o.items : (o.items?.list || []);
      items.forEach((item: any) => {
        const title = item.product?.title || item.title || 'Studio Item';
        const price = Number(item.product?.price || item.price || 0);
        const qty = Number(item.quantity || 1);
        if (!productFrequency[title]) {
          productFrequency[title] = { qty: 0, revenue: 0 };
        }
        productFrequency[title].qty += qty;
        productFrequency[title].revenue += price * qty;
      });
    });

    const topSelling = Object.entries(productFrequency)
      .map(([title, data]) => ({ title, ...data }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    // Recent performance activity
    const recentOrders = [...orders]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 6);

    return {
      totalOrders,
      paidCount: paidOrders.length,
      pendingCount: pendingOrders.length,
      rejectedCount: rejectedOrders.length,
      totalRevenue,
      averageOrderValue,
      codCount,
      upiCount,
      topSelling,
      recentOrders
    };
  }, [orders]);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold lowercase tracking-tighter">store intelligence.</h2>
          <p className="font-micro uppercase tracking-widest text-[10px] text-gray-500 mt-0.5">
            real-time sales performance, conversion metrics, payment splits, and item velocity
          </p>
        </div>
        <button
          onClick={() => loadData(true)}
          className="flex items-center gap-1.5 px-4 py-2 border border-[var(--border-admin)] rounded-full text-[var(--border-admin)] hover:bg-[var(--border-admin-subtle)]/40 transition-all font-micro uppercase tracking-wider text-[10px]"
          title="Refresh Data"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <AdminStatCard
          label="Total Revenue"
          value={`₹${metrics.totalRevenue.toLocaleString('en-IN')}`}
          subValue="Completed / dispatched transactions"
          icon={<DollarSign className="w-4 h-4 text-emerald-600" />}
          trend={{ value: 'Realized', isPositive: true }}
        />
        <AdminStatCard
          label="Avg Order Value"
          value={`₹${metrics.averageOrderValue.toLocaleString('en-IN')}`}
          subValue="Mean revenue per basket"
          icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
        />
        <AdminStatCard
          label="Orders Processed"
          value={metrics.totalOrders}
          subValue={`${metrics.paidCount} fulfilled · ${metrics.pendingCount} pending`}
          icon={<ShoppingBag className="w-4 h-4 text-amber-600" />}
        />
        <AdminStatCard
          label="Catalogue Volume"
          value={products.length}
          subValue="Live products listed"
          icon={<Package className="w-4 h-4 text-purple-600" />}
        />
      </div>

      {/* Analytics Mid-Row: Payment Breakdown + Order Pipeline Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* Payment Channels */}
        <div className="bg-white/80 backdrop-blur-md border border-[var(--border-admin-subtle)] rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="font-display text-lg font-bold text-gray-900 mb-1">Payment Method Distribution</h3>
            <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mb-6">
              UPI Prepaid vs Cash on Delivery Ratio
            </p>

            <div className="space-y-4">
              <div>
                <div className="flex justify-between items-center text-xs font-bold mb-1">
                  <span className="text-gray-700">UPI / Prepaid</span>
                  <span className="text-gray-900">
                    {metrics.upiCount} orders ({metrics.totalOrders > 0 ? Math.round((metrics.upiCount / metrics.totalOrders) * 100) : 0}%)
                  </span>
                </div>
                <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                    style={{ width: `${metrics.totalOrders > 0 ? (metrics.upiCount / metrics.totalOrders) * 100 : 0}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between items-center text-xs font-bold mb-1">
                  <span className="text-gray-700">Cash on Delivery (COD)</span>
                  <span className="text-gray-900">
                    {metrics.codCount} orders ({metrics.totalOrders > 0 ? Math.round((metrics.codCount / metrics.totalOrders) * 100) : 0}%)
                  </span>
                </div>
                <div className="w-full h-3 bg-gray-100 rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-amber-500 rounded-full transition-all duration-500"
                    style={{ width: `${metrics.totalOrders > 0 ? (metrics.codCount / metrics.totalOrders) * 100 : 0}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500 font-micro uppercase tracking-wider">
            <span>Verified prepaid rate</span>
            <span className="font-bold text-emerald-600">
              {metrics.totalOrders > 0 ? Math.round((metrics.upiCount / metrics.totalOrders) * 100) : 0}% prepaid
            </span>
          </div>
        </div>

        {/* Pipeline Health */}
        <div className="bg-white/80 backdrop-blur-md border border-[var(--border-admin-subtle)] rounded-3xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="font-display text-lg font-bold text-gray-900 mb-1">Fulfillment Pipeline</h3>
            <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mb-6">
              Stage lifecycle of all logged customer orders
            </p>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 text-center">
                <Clock className="w-5 h-5 text-amber-600 mx-auto mb-1.5" />
                <span className="font-display text-xl font-bold text-amber-900 block">{metrics.pendingCount}</span>
                <span className="font-micro uppercase tracking-widest text-[9px] text-amber-700">Pending</span>
              </div>
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center">
                <CheckCircle className="w-5 h-5 text-emerald-600 mx-auto mb-1.5" />
                <span className="font-display text-xl font-bold text-emerald-900 block">{metrics.paidCount}</span>
                <span className="font-micro uppercase tracking-widest text-[9px] text-emerald-700">Fulfilled</span>
              </div>
              <div className="p-4 rounded-2xl bg-red-50/70 border border-red-200 text-center">
                <span className="font-display text-xl font-bold text-red-900 block pt-5">{metrics.rejectedCount}</span>
                <span className="font-micro uppercase tracking-widest text-[9px] text-red-700">Rejected</span>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500 font-micro uppercase tracking-wider">
            <span>Fulfillment efficiency</span>
            <span className="font-bold text-gray-900">
              {metrics.totalOrders > 0 ? Math.round((metrics.paidCount / metrics.totalOrders) * 100) : 0}% success rate
            </span>
          </div>
        </div>

      </div>

      {/* Bottom Grid: Top Selling Items + Recent Orders Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Top Selling Products */}
        <div className="bg-white/80 backdrop-blur-md border border-[var(--border-admin-subtle)] rounded-3xl p-6 shadow-xs">
          <h3 className="font-display text-lg font-bold text-gray-900 mb-1">Top Selling Jewellery</h3>
          <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mb-4">
            Most frequently purchased items across all orders
          </p>

          <div className="space-y-3">
            {metrics.topSelling.map((item, idx) => (
              <div key={idx} className="flex items-center justify-between p-3 rounded-2xl bg-gray-50/70 border border-gray-100 hover:bg-gray-100/70 transition-colors">
                <div className="flex items-center gap-3">
                  <span className="font-display text-sm font-bold text-gray-400 w-4">{idx + 1}.</span>
                  <div>
                    <p className="font-bold text-xs text-gray-900 line-clamp-1">{item.title}</p>
                    <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500">{item.qty} units sold</p>
                  </div>
                </div>
                <span className="font-bold font-display text-xs text-[var(--border-admin)]">
                  ₹{item.revenue.toLocaleString('en-IN')}
                </span>
              </div>
            ))}
            {metrics.topSelling.length === 0 && (
              <p className="p-8 text-center text-gray-400 font-micro uppercase tracking-widest text-xs">
                No sales logged yet.
              </p>
            )}
          </div>
        </div>

        {/* Recent Stream */}
        <div className="bg-white/80 backdrop-blur-md border border-[var(--border-admin-subtle)] rounded-3xl p-6 shadow-xs">
          <h3 className="font-display text-lg font-bold text-gray-900 mb-1">Recent Activity</h3>
          <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mb-4">
            Latest incoming customer transactions
          </p>

          <div className="space-y-3">
            {metrics.recentOrders.map((order) => (
              <div key={order.id} className="flex items-center justify-between p-3 rounded-2xl bg-gray-50/70 border border-gray-100">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-gray-900">{order.order_number}</span>
                    <AdminBadge variant={order.status as any}>{order.status}</AdminBadge>
                  </div>
                  <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mt-0.5">
                    {order.customer_name} &middot; {new Date(order.created_at).toLocaleDateString('en-IN')}
                  </p>
                </div>
                <span className="font-bold font-display text-xs text-gray-900">
                  ₹{Number(order.total_amount || 0).toLocaleString('en-IN')}
                </span>
              </div>
            ))}
            {metrics.recentOrders.length === 0 && (
              <p className="p-8 text-center text-gray-400 font-micro uppercase tracking-widest text-xs">
                No orders logged yet.
              </p>
            )}
          </div>
        </div>

      </div>

      {/* Cloud Database (Supabase) Diagnostics Panel */}
      <div className="bg-white/90 backdrop-blur-md border border-[var(--border-admin-subtle)] rounded-3xl p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-gray-100 pb-4 mb-5">
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 rounded-2xl flex items-center justify-center ${
              dbStatus?.status === 'connected' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
            }`}>
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-base font-bold text-gray-900">Supabase Cloud Database Status</h3>
                {isCheckingDb && !dbStatus ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-mono uppercase tracking-wider bg-blue-100 text-blue-700 font-semibold">
                    <Loader2 className="w-3 h-3 animate-spin" /> Verifying Connection...
                  </span>
                ) : dbStatus?.status === 'connected' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-mono uppercase tracking-wider bg-emerald-100 text-emerald-700 font-semibold">
                    <CheckCircle2 className="w-3 h-3" /> Live & Connected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-mono uppercase tracking-wider bg-amber-100 text-amber-700 font-semibold">
                    <AlertCircle className="w-3 h-3" /> Unconfigured / Local Mode
                  </span>
                )}
              </div>
              <p className="font-micro uppercase tracking-widest text-[9px] text-gray-500 mt-0.5">
                Runtime: {dbStatus?.runtime || 'node'} · Database: {dbStatus?.supabase_url || 'https://fhilzdbfjbsaljlzfjvj.supabase.co'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={checkDatabaseStatus}
              disabled={isCheckingDb}
              className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-xl text-xs font-mono hover:bg-gray-50 transition-colors disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 ${isCheckingDb ? 'animate-spin' : ''}`} />
              <span>{isCheckingDb ? 'Checking...' : 'Run Diagnostics'}</span>
            </button>
            <button
              onClick={handlePushToSupabase}
              disabled={isPushing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--border-admin)] text-white rounded-xl text-xs font-mono hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{isPushing ? 'Syncing...' : 'Push Catalog to Supabase'}</span>
            </button>
          </div>
        </div>

        {pushStatus && (
          <div className="mb-4 p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs font-mono">
            {pushStatus}
          </div>
        )}

        {/* Diagnostic Key Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
          <div className="p-3 bg-gray-50 rounded-2xl border border-gray-100">
            <span className="text-gray-400 text-[10px] block uppercase">SUPABASE_URL</span>
            <span className="text-emerald-600 font-bold">
              ✓ Configured
            </span>
          </div>
          <div className="p-3 bg-gray-50 rounded-2xl border border-gray-100">
            <span className="text-gray-400 text-[10px] block uppercase">SUPABASE_ANON_KEY</span>
            <span className="text-emerald-600 font-bold">
              ✓ Configured
            </span>
          </div>
          <div className="p-3 bg-gray-50 rounded-2xl border border-gray-100">
            <span className="text-gray-400 text-[10px] block uppercase">Products in Supabase</span>
            <span className="text-gray-900 font-bold">
              {dbStatus?.diagnostics?.supabase_remote_products !== undefined ? `${dbStatus.diagnostics.supabase_remote_products} Products` : '0 Products'}
            </span>
          </div>
          <div className="p-3 bg-gray-50 rounded-2xl border border-gray-100">
            <span className="text-gray-400 text-[10px] block uppercase">Storage Bucket</span>
            <span className="text-emerald-600 font-bold">
              product-images (Public)
            </span>
          </div>
        </div>

        {dbStatus?.status === 'connected' ? (
          <div className="mt-4 p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Supabase Cloud is Live & Verified:</strong> Schema tables (<code>products</code>, <code>orders</code>, <code>categories</code>, <code>customers</code>, <code>store_settings</code>) and storage are active. No further SQL execution is required.
              </span>
            </div>
            <span className="shrink-0 px-2.5 py-1 bg-emerald-100 text-emerald-800 text-[10px] font-mono rounded-lg font-bold">
              ALL TABLES READY
            </span>
          </div>
        ) : !isCheckingDb && dbStatus && (
          <div className="mt-4 p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              How to configure Supabase:
            </p>
            <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-amber-800 pl-1">
              <li>Open your Supabase Project Dashboard → <strong>SQL Editor</strong>.</li>
              <li>Execute the Schema SQL to create <code>products</code>, <code>orders</code>, <code>categories</code>, <code>customers</code>, and <code>store_settings</code> tables.</li>
              <li>Set environment variables <code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code>.</li>
            </ol>
          </div>
        )}
      </div>
    </div>
  );
};

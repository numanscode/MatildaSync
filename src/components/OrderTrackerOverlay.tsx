import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getOrderDetails } from '../lib/supabaseClient';

export const OrderTrackerOverlay: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const orderNumber = searchParams.get('order');
  const [statusData, setStatusData] = useState<{ status: string; tracking_info?: string; rejection_reason?: string; is_cod?: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchStatus = React.useCallback(async (forceFresh = false) => {
    if (!orderNumber) return;
    setLoading(true);
    try {
      // 1. Check Supabase Database & Backend API (cached unless forceFresh)
      const order = await getOrderDetails(orderNumber, forceFresh);
      if (order) {
        const isCod = order.utr_number?.toUpperCase().includes('COD');
        setStatusData({
          status: order.status || 'pending',
          tracking_info: order.tracking_number ? `${order.courier_name || 'Delhivery'}: ${order.tracking_number}` : undefined,
          rejection_reason: order.rejection_reason,
          is_cod: isCod
        });
        setLoading(false);
        return;
      }

      // 2. Check local storage
      const localStr = localStorage.getItem('matilda_local_orders');
      if (localStr) {
        const localArr = JSON.parse(localStr);
        const found = Array.isArray(localArr) ? localArr.find((o: any) => o.order_number === orderNumber) : null;
        if (found) {
          const isCod = found.utr_number?.toUpperCase().includes('COD');
          setStatusData({
            status: found.status || 'pending',
            rejection_reason: found.rejection_reason,
            is_cod: isCod
          });
          setLoading(false);
          return;
        }
      }

      // Default fallback if not found
      setStatusData((prev) => prev || { status: 'pending', is_cod: false });
    } catch (err) {
      console.error('Failed to fetch status', err);
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    if (!orderNumber) return;
    fetchStatus(false);
  }, [orderNumber, fetchStatus]);

  if (!orderNumber) return null;

  return (
    <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 w-[90%] max-w-md bg-[var(--bg-primary)] border border-[var(--border-main)] p-6 shadow-2xl rounded-2xl">
      <div className="flex justify-between items-start mb-4">
        <div>
          <h3 className="text-xs font-micro uppercase tracking-widest text-[var(--text-secondary)] mb-1">Order Tracker</h3>
          <p className="text-lg font-display font-bold">{orderNumber}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => fetchStatus(true)}
            disabled={loading}
            className="text-xs font-micro uppercase tracking-widest border border-[var(--border-main)] px-3 py-1 rounded-full hover:bg-[var(--text-primary)] hover:text-[var(--bg-primary)] transition-colors disabled:opacity-50"
          >
            {loading ? '...' : 'Refresh'}
          </button>
          <button onClick={() => { searchParams.delete('order'); setSearchParams(searchParams); }} className="text-xs font-micro uppercase tracking-widest border border-[var(--border-main)] px-3 py-1 rounded-full hover:bg-[var(--text-primary)] hover:text-[var(--bg-primary)] transition-colors">
            Close
          </button>
        </div>
      </div>

      <div className="pt-4 border-t border-[var(--border-main)]">
        {loading && !statusData ? (
          <p className="text-sm font-micro lowercase text-[var(--text-secondary)]">checking status...</p>
        ) : statusData ? (
          <div className="text-sm font-micro lowercase space-y-1">
            {statusData.status === 'pending' && (
              statusData.is_cod ? (
                <p className="text-[var(--border-maroon)] font-medium">order received (cash on delivery)! your order is being processed and packed at the studio. please keep exact cash ready upon delivery.</p>
              ) : (
                <p className="text-[var(--text-dominant)] font-medium">your payment is being verified. you will receive your order confirmation shortly with the order number for tracking.</p>
              )
            )}
            {statusData.status === 'paid' && <p className="text-[var(--border-maroon)] font-semibold">order confirmed! your piece is being packed at the studio.</p>}
            {(statusData.status === 'rejected' || statusData.status === 'cancelled') && <p className="text-[var(--border-maroon)] font-medium">we couldn't process this order{statusData.rejection_reason ? `: ${statusData.rejection_reason}` : ''}. please message us.</p>}
            {statusData.status === 'shipped' && <p className="text-[var(--border-maroon)] font-semibold">your piece has been shipped! {statusData.tracking_info ? `tracking: ${statusData.tracking_info}` : ''}</p>}
            {statusData.status === 'delivered' && <p className="text-[var(--border-maroon)] font-semibold">your order has been delivered. thank you for choosing matilda.</p>}
          </div>
        ) : (
          <p className="text-sm font-micro lowercase text-[var(--border-maroon)]">order not found.</p>
        )}
      </div>
    </div>
  );
};

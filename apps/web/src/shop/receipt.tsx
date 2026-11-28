import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { vnd } from './api';
import { Icon, Img, useShop } from './ui';

// ================================================================ hóa đơn in từ máy (phiếu tạm tính ở quầy, hóa đơn đơn hàng)
export interface ReceiptLine { name: string; flash?: boolean; quantity: number; unitPrice: number | null; lineTotal: number | null; imageUrl: string | null }

/** Nội dung tờ hóa đơn. code có → "Mã đơn …", không có → số món (phiếu tạm tính). */
export function ReceiptPaper({ title, code, when, lines, total, children, label }: {
  title: string; code?: string; when: Date; lines: ReceiptLine[]; total: number | null; children?: ReactNode; label: string;
}) {
  const { cfg } = useShop();
  const count = lines.reduce((t, l) => t + l.quantity, 0);
  return (
    <div className="rc-paper" role="document" aria-label={label}>
      <div className="rc-shop">{cfg.shopName}</div>
      <div className="rc-title">{title}</div>
      <div className="rc-meta"><span>{code ? <>Mã đơn <b>{code}</b></> : <><b>{count}</b> món</>}</span><span>{when.toLocaleDateString('vi-VN')} {when.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span></div>
      <div className="rc-trays">{lines.slice(0, 4).map((l, i) => <span key={i}><Img src={l.imageUrl} alt="" /><i /></span>)}</div>
      <div className="rc-lines">
        {lines.map((l, idx) => (
          <div key={idx} className="rc-line">
            <span className="nm">{l.flash && <span className="flash">{Icon.bolt(10)}</span>}{l.name}</span>
            <span className="q">×{l.quantity}{l.unitPrice !== null ? ` · ${vnd(l.unitPrice)}` : ''}</span>
            <b>{l.lineTotal !== null ? vnd(l.lineTotal) : '—'}</b>
          </div>
        ))}
      </div>
      <div className="rc-total">{total !== null ? <><span>Tổng · {count} món</span><b>{vnd(total)}</b></> : <span>Cửa hàng sẽ báo giá khi gọi xác nhận đơn</span>}</div>
      {children}
    </div>
  );
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Máy in hóa đơn: tờ giấy trượt xuống từ khe máy theo từng nhịp như máy in nhiệt (đầu giấy ra trước, tên cửa hàng
 * dừng ngay dưới khe). run = false → giấy nằm sẵn, không chạy hiệu ứng.
 */
export function ReceiptPrinter({ run = true, children }: { run?: boolean; children: ReactNode }) {
  const { cfg } = useShop();
  const feed = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(run);
  useLayoutEffect(() => {
    const paper = feed.current?.firstElementChild as HTMLElement | null;
    if (!run || !paper || typeof paper.animate !== 'function' || reducedMotion()) { setPrinting(false); return; }
    const h = paper.offsetHeight + 24; // + mép răng cưa
    const n = Math.max(8, Math.min(26, Math.round(h / 40)));
    const y = (k: number) => `translateY(${Math.round(-(1 - k / n) * h)}px)`;
    // mỗi nhịp: đẩy giấy ra (72% thời gian nhịp) rồi khựng lại một chút
    const kf: Keyframe[] = [];
    for (let k = 0; k < n; k++) {
      kf.push({ transform: y(k), offset: k / n, easing: 'cubic-bezier(.3,.65,.35,1)' });
      kf.push({ transform: y(k + 1), offset: (k + 0.72) / n });
    }
    kf.push({ transform: y(n), offset: 1 });
    setPrinting(true);
    const anim = paper.animate(kf, { duration: Math.max(2000, Math.min(3800, h * 4.2)), delay: 280, fill: 'backwards' });
    anim.onfinish = () => setPrinting(false);
    return () => anim.cancel();
  }, [run]);
  return (
    <div className={`rc ${printing ? 'printing' : ''}`}>
      <div className="rc-slot"><span><b>{cfg.shopName} · {printing ? 'Đang in hóa đơn…' : 'Máy in hóa đơn'}</b><em className="led" aria-hidden="true" /></span><i /></div>
      <div className="rc-feed" ref={feed}>{children}</div>
    </div>
  );
}

/** Khung kính mờ giữa màn hình (nền phía sau làm mờ) chứa máy in hóa đơn. Esc / bấm ra ngoài / × để đóng. */
export function ReceiptModal({ label, onClose, actions, children }: { label: string; onClose: () => void; actions: ReactNode; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('rcm-open');
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.body.classList.remove('rcm-open');
      window.removeEventListener('keydown', onKey);
      prev?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="rcm" role="dialog" aria-modal="true" aria-label={label}>
      <div className="rcm-back" onClick={() => close.current()} />
      <div className="rcm-panel" ref={panel} tabIndex={-1}>
        <button type="button" className="rcm-x" aria-label="Đóng" onClick={() => close.current()}>×</button>
        <div className="rcm-scroll">{children}</div>
        <div className="rcm-actions">{actions}</div>
      </div>
    </div>,
    document.body,
  );
}

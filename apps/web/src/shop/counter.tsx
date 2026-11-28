import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { lsGet, lsSet, shopApi, telLink, vnd, zaloLink, type ProductCard, type ProductList } from './api';
import { cart, lineEstimate, useCart, useCartCount } from './cart';
import { splitName } from './format';
import { Icon, Img, toast, useAsync, useShop } from './ui';
import { ReceiptModal, ReceiptPaper, ReceiptPrinter, type ReceiptLine } from './receipt';

// ================================================================ thêm vào giỏ (dùng chung: băng chuyền, thẻ hàng, kéo thả)
/** Bay ảnh từ chỗ bấm vào giỏ (giỏ lưới nếu đang thấy, không thì nút Giỏ ở đầu trang). */
export function flyToBasket(from: Element | null, src: string | null) {
  if (!from || !src || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const visible = (el: Element | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight ? r : null; };
  const target = visible(document.querySelector('.cn-basket .wire')) ?? visible(document.querySelector('.sh-basket'));
  const a = from.getBoundingClientRect();
  if (!target || !a.width) return;
  const img = document.createElement('img');
  img.src = src; img.className = 'cn-fly';
  Object.assign(img.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.appendChild(img);
  const dx = target.left + target.width / 2 - (a.left + a.width / 2);
  const dy = target.top + target.height / 2 - (a.top + a.height / 2);
  img.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 70}px) scale(.55)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${dx}px, ${dy}px) scale(.18)`, opacity: 0.2 },
  ], { duration: 700, easing: 'cubic-bezier(.45,.05,.3,1)' }).onfinish = () => { img.remove(); bumpBaskets(); };
}

/** Giỏ lưới + nút Giỏ ở đầu trang nảy lên khi có món mới. */
function bumpBaskets() {
  document.querySelectorAll('.cn-basket, .sh-basket').forEach((el) => { el.classList.remove('bump'); void (el as HTMLElement).offsetWidth; el.classList.add('bump'); });
}

/** Hàng một loại, còn hàng → cho thẳng vào giỏ (kèm hiệu ứng); nhiều phân loại → mở trang chi tiết để chọn. */
export function addCard(p: ProductCard, nav: (to: string) => void, from?: Element | null) {
  if (p.variantId && p.variantCount === 1 && p.inStock) {
    cart.add({ variantId: p.variantId, productId: p.id, name: p.name, variantName: null, imageUrl: p.imageUrl, price: p.price, flash: p.flash, maxQuantity: p.maxQuantity ?? 999 }, 1);
    flyToBasket(from ?? null, p.imageUrl);
    toast('Đã cho vào giỏ');
  } else if (!p.inStock) toast('Món này tạm hết hàng', 'err');
  else { nav(`/p/${p.id}`); toast('Chọn phân loại rồi thêm vào giỏ'); }
}

/** Tạm tính giỏ theo cấu hình hiện giá (null = có món ẩn giá). */
export function useCartTotal() {
  const { cfg } = useShop();
  const items = useCart();
  const shown = items.map((i) => ({ ...i, price: cfg.showPrice ? i.price : null, flash: i.flash && { ...i.flash, price: cfg.showFlashPrice === false ? null : i.flash.price } }));
  const est = shown.map(lineEstimate);
  /** dòng phiếu tạm tính: đơn giá chỉ hiện khi cả dòng cùng một giá (toàn giá thường hoặc toàn giá Flash Sale) */
  const lines: ReceiptLine[] = shown.map((i, k) => {
    const { total, flashQty } = est[k];
    const unit = total === null ? null : flashQty === 0 ? i.price : flashQty === i.quantity ? i.flash!.price : null;
    return { name: splitName(i.name).title + (i.variantName ? ` · ${i.variantName}` : ''), flash: flashQty > 0, quantity: i.quantity, unitPrice: unit, lineTotal: total, imageUrl: i.imageUrl };
  });
  return { items, lines, count: items.reduce((s, i) => s + i.quantity, 0), total: est.every((e) => e.total !== null) ? est.reduce((s, e) => s + (e.total ?? 0), 0) : null };
}

// ================================================================ kéo món vào giỏ (chuột, cảm ứng: chạm giữ rồi kéo)
const COARSE = () => matchMedia('(pointer: coarse)').matches;

/**
 * Kéo thả tự làm bằng sự kiện con trỏ / chạm (kéo thả HTML5 không chạy trên điện thoại):
 * - chuột: nhấn giữ món rồi rê đi quá 6px là nhấc món lên;
 * - cảm ứng: chạm giữ ~0,3 giây (không di ngón) là nhấc món lên, sau đó kéo không cuộn trang; di ngón sớm = cuộn băng chuyền như thường.
 * Ảnh món đi theo con trỏ; thả lên giỏ lưới hoặc ô "Thả vào giỏ" nổi ở cuối màn hình là cho vào giỏ.
 */
function useBeltDrag(beltRef: RefObject<HTMLDivElement>, list: ProductCard[], enabled: boolean, cb: { grab: () => void; release: (ms?: number) => void; onDrag: (p: ProductCard | null) => void }) {
  const nav = useNavigate();
  const listRef = useRef(list); listRef.current = list;
  const cbRef = useRef(cb); cbRef.current = cb;
  useEffect(() => {
    const belt = beltRef.current;
    if (!belt || !enabled) return;
    let p: ProductCard | null = null; let item: HTMLElement | null = null; let ghost: HTMLElement | null = null; let over: HTMLElement | null = null;
    let sx = 0; let sy = 0; let ox = 0; let oy = 0; let timer = 0; let active = false; let suppress = false;

    const pick = (t: EventTarget | null) => {
      const el = t instanceof Element ? t : null;
      if (!el || el.closest('.plus')) return false;
      const it = el.closest<HTMLElement>('.cn-item[data-i]');
      const prod = it ? listRef.current[Number(it.dataset.i)] : undefined;
      if (!it || !prod || !prod.inStock) return false;
      item = it; p = prod; return true;
    };
    // ô nổi trước (nằm đè lên giỏ lưới khi giỏ ở cuối màn hình)
    const hit = (x: number, y: number) => [document.querySelector<HTMLElement>('.cn-dock'), document.querySelector<HTMLElement>('.cn-basket .wire')].find((t): t is HTMLElement => {
      if (!t) return false;
      const r = t.getBoundingClientRect();
      return r.width > 0 && x >= r.left - 18 && x <= r.right + 18 && y >= r.top - 18 && y <= r.bottom + 18;
    }) ?? null;
    const place = (x: number, y: number) => {
      if (!ghost) return;
      ghost.style.transform = `translate(${x - ox}px, ${y - oy}px) rotate(-5deg)`;
      const t = hit(x, y);
      if (t !== over) { over?.classList.remove('over'); t?.classList.add('over'); over = t; }
    };
    const start = (x: number, y: number, touch: boolean) => {
      if (!p || !item) return;
      active = true; suppress = true;
      const src = item.querySelector<HTMLImageElement>('.pic img')?.currentSrc || p.imageUrl || '';
      const size = touch ? 96 : 110;
      ghost = document.createElement('div');
      ghost.className = 'cn-ghost';
      ghost.style.width = ghost.style.height = `${size}px`;
      if (src) { const im = document.createElement('img'); im.src = src; im.alt = ''; ghost.appendChild(im); }
      const plus = document.createElement('b'); plus.textContent = '+'; ghost.appendChild(plus);
      document.body.appendChild(ghost);
      // cảm ứng: ảnh nổi phía trên ngón tay cho khỏi bị che
      ox = size / 2; oy = touch ? size + 22 : size / 2;
      item.classList.remove('pressing'); item.classList.add('lifted');
      document.body.classList.add('cn-dragging');
      cbRef.current.grab(); cbRef.current.onDrag(p);
      navigator.vibrate?.(12);
      place(x, y);
    };
    const finish = (drop: boolean) => {
      window.clearTimeout(timer);
      item?.classList.remove('pressing');
      if (active && ghost && p && item) {
        const g = ghost; const target = drop ? over : null; const from = g.style.transform; const prod = p;
        over?.classList.remove('over'); over = null;
        const gr = g.getBoundingClientRect();
        if (target) {
          const tr = target.getBoundingClientRect();
          g.animate([{ transform: from, opacity: 1 }, { transform: `translate(${tr.left + tr.width / 2 - gr.width / 2}px, ${tr.top + tr.height * 0.4 - gr.height / 2}px) scale(.25)`, opacity: 0.3 }], { duration: 300, easing: 'cubic-bezier(.4,0,.7,1)' }).onfinish = () => { g.remove(); bumpBaskets(); };
          addCard(prod, nav, null);
        } else {
          const r = (item.querySelector('.pic img') ?? item).getBoundingClientRect();
          g.animate([{ transform: from, opacity: 1 }, { transform: `translate(${r.left + r.width / 2 - gr.width / 2}px, ${r.top + r.height / 2 - gr.height / 2}px) scale(.8)`, opacity: 0 }], { duration: 260, easing: 'ease-out' }).onfinish = () => g.remove();
        }
        g.style.opacity = '0'; // trạng thái cuối khi hiệu ứng xong
        window.setTimeout(() => g.remove(), 700); // phòng khi trang ẩn, hiệu ứng không chạy hết
        item.classList.remove('lifted');
        document.body.classList.remove('cn-dragging');
        cbRef.current.onDrag(null); cbRef.current.release();
        window.setTimeout(() => { suppress = false; }, 50);
      }
      active = false; ghost = null; p = null; item = null;
    };

    // ---- chuột (và bút / bàn di của iPad: pointerType "mouse")
    const onMove = (e: PointerEvent) => {
      if (!active) { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 6) start(e.clientX, e.clientY, false); return; }
      place(e.clientX, e.clientY);
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); finish(true); };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !pick(e.target)) return;
      e.preventDefault(); // không để trình duyệt kéo ảnh / đường dẫn
      sx = e.clientX; sy = e.clientY;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp, { once: true });
    };

    // ---- cảm ứng: chạm giữ để nhấc món
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { finish(false); return; }
      if (!pick(e.target)) return;
      const t = e.touches[0]; sx = t.clientX; sy = t.clientY;
      item!.classList.add('pressing');
      timer = window.setTimeout(() => start(sx, sy, true), 300);
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!active) {
        if (p && Math.hypot(t.clientX - sx, t.clientY - sy) > 9) { window.clearTimeout(timer); item?.classList.remove('pressing'); p = null; item = null; }
        return;
      }
      if (e.cancelable) e.preventDefault(); // đang kéo món: không cuộn trang / băng chuyền
      place(t.clientX, t.clientY);
    };
    const onTouchEnd = (e: TouchEvent) => { if (active && e.cancelable) e.preventDefault(); finish(e.type === 'touchend'); };
    const onClick = (e: MouseEvent) => { if (suppress) { e.preventDefault(); e.stopPropagation(); } };
    const onMenu = (e: Event) => { if ((e.target as Element | null)?.closest?.('.cn-item')) e.preventDefault(); };

    belt.addEventListener('pointerdown', onDown);
    belt.addEventListener('touchstart', onTouchStart, { passive: true });
    belt.addEventListener('touchmove', onTouchMove, { passive: false });
    belt.addEventListener('touchend', onTouchEnd);
    belt.addEventListener('touchcancel', onTouchEnd);
    belt.addEventListener('click', onClick, true);
    belt.addEventListener('contextmenu', onMenu);
    return () => {
      finish(false);
      belt.removeEventListener('pointerdown', onDown);
      belt.removeEventListener('touchstart', onTouchStart);
      belt.removeEventListener('touchmove', onTouchMove);
      belt.removeEventListener('touchend', onTouchEnd);
      belt.removeEventListener('touchcancel', onTouchEnd);
      belt.removeEventListener('click', onClick, true);
      belt.removeEventListener('contextmenu', onMenu);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [enabled]);
}

/** Ô "Thả vào giỏ" nổi ở cuối màn hình khi đang kéo một món (để không phải cuộn tới giỏ lưới). */
function DragDock({ p }: { p: ProductCard }) {
  return createPortal(
    <div className="cn-dock" aria-hidden="true">
      <WireBasket />
      <span><b>Thả vào giỏ</b><small>{splitName(p.name, p.brand).title}</small></span>
    </div>,
    document.body,
  );
}

/** Hướng dẫn lần đầu: giữ món rồi kéo vào giỏ, hoặc bấm +. Ẩn khi khách đã cho món vào giỏ hoặc bấm "Đã hiểu". */
function BeltCoach() {
  const count = useCartCount();
  const first = useRef(count);
  const [show, setShow] = useState(() => !lsGet<number>('shop.coach', 0));
  const done = () => { setShow(false); lsSet('shop.coach', 1); };
  useEffect(() => { if (show && count > first.current) done(); }, [count]);
  if (!show) return null;
  const touch = COARSE();
  return (
    <div className="cn-coach" role="note">
      <span className="hand" aria-hidden="true">{Icon.hand(18)}</span>
      <span className="t">{touch ? <><b>Chạm giữ</b> một món rồi <b>kéo xuống giỏ</b></> : <><b>Kéo</b> một món <b>thả vào giỏ</b></>}<span className="or"> · hoặc bấm <i>+</i></span></span>
      <button type="button" onClick={done}>Đã hiểu</button>
    </div>
  );
}

// ================================================================ quầy: băng chuyền + giỏ + quầy thu ngân
export function Counter() {
  const { cfg } = useShop();
  const { data } = useAsync<ProductList>('belt', () => shopApi.products({ sort: 'best', ready: 1, pageSize: 16 }));
  const items = data?.items ?? [];
  const photo = cfg.bannerUrl;
  const [dragP, setDragP] = useState<ProductCard | null>(null);
  return (
    <section className={`cn ${photo ? 'photo' : ''}`} aria-label="Quầy hàng">
      <div className="cn-scene" style={photo ? { backgroundImage: `url("${photo.replace(/"/g, '%22')}")` } : undefined}>
        {!photo && <Arches />}
        <div className="cn-copy">
          <span className="cn-eyebrow">{cfg.shopName} · Mỹ phẩm chính hãng</span>
          <h1>Rạng rỡ hơn mỗi ngày.</h1>
          <p>{cfg.intro || 'Chăm da, trang điểm, nước hoa — chọn món trên quầy, cửa hàng gọi xác nhận rồi giao tận nơi.'}</p>
        </div>
        {cfg.allowOrder && <BeltCoach />}
        <Belt items={items} loading={!data} onDrag={setDragP} />
      </div>
      <CounterDesk />
      {dragP && <DragDock p={dragP} />}
    </section>
  );
}

/** Kệ vòm phát sáng phía sau quầy (dựng bằng CSS khi cửa hàng chưa có ảnh bìa). */
function Arches() {
  return (
    <div className="cn-arches" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className={`arch a${i}`}>
          <i className="shelf s1" /><i className="shelf s2" /><i className="shelf s3" />
          <span className="bottles">{Array.from({ length: i === 1 ? 7 : 5 }).map((_, k) => <b key={k} style={{ height: `${10 + ((k * 7 + i * 3) % 11)}px` }} />)}</span>
        </div>
      ))}
    </div>
  );
}

function Belt({ items, loading, onDrag }: { items: ProductCard[]; loading: boolean; onDrag: (p: ProductCard | null) => void }) {
  const { cfg } = useShop();
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const hold = useRef(false);
  const resume = useRef<number>();
  const loop = items.length >= 5; // đủ món thì chạy vòng (nhân đôi danh sách)
  const list = loop ? [...items, ...items] : items;

  useEffect(() => {
    const el = ref.current;
    if (!el || !loop) return;
    let raf = 0; let last = performance.now(); let acc = 0;
    const tick = (t: number) => {
      const dt = Math.min(64, t - last); last = t;
      if (!paused && !hold.current && document.visibilityState === 'visible') {
        acc += dt * 0.032;
        const step = Math.floor(acc);
        if (step) { acc -= step; el.scrollLeft += step; }
        const half = el.scrollWidth / 2;
        if (el.scrollLeft >= half) el.scrollLeft -= half;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, loop, items.length]);

  const grab = () => { hold.current = true; window.clearTimeout(resume.current); };
  const release = (ms = 2200) => { window.clearTimeout(resume.current); resume.current = window.setTimeout(() => { hold.current = false; }, ms); };
  const step = (d: 1 | -1) => {
    const el = ref.current; if (!el) return;
    grab();
    const w = (el.querySelector('.cn-item') as HTMLElement | null)?.offsetWidth ?? 150;
    if (loop && d < 0 && el.scrollLeft < w * 2) el.scrollLeft += el.scrollWidth / 2;
    el.scrollBy({ left: d * (w + 12) * 2, behavior: 'smooth' });
    release(3500);
  };
  useBeltDrag(ref, list, !!cfg.allowOrder && !loading, { grab, release, onDrag });

  return (
    <div className="cn-belt-wrap">
      <div
        className="cn-belt" ref={ref}
        onMouseEnter={grab} onMouseLeave={() => release(600)} onTouchStart={grab} onTouchEnd={() => release()} onFocus={grab} onBlur={() => release(600)}
      >
        {loading && Array.from({ length: 6 }).map((_, i) => <div key={i} className="cn-item sk"><span className="pic" /><span className="tray" /><span className="tag"><i /><i /></span></div>)}
        {list.map((p, i) => {
          const dup = loop && i >= items.length;
          const { title } = splitName(p.name, p.brand);
          return (
            <div
              key={`${p.id}-${i}`} data-i={i} className={`cn-item ${p.inStock ? '' : 'oos'}`} aria-hidden={dup || undefined}
            >
              <Link to={`/p/${p.id}`} className="pic" tabIndex={dup ? -1 : undefined} aria-label={p.name} draggable={false}>
                <Img src={p.imageUrl} alt="" />
                {p.flash && <span className="flag flash">{Icon.bolt(10)} -{p.flash.discountPercent}%</span>}
                {!p.flash && p.type === 'COMBO' && <span className="flag">Combo</span>}
              </Link>
              <span className="tray" />
              <div className="tag">
                <Link to={`/p/${p.id}`} tabIndex={dup ? -1 : undefined} className="nm" draggable={false}>{title}</Link>
                <span className="pr">{cardPrice(p, cfg.showPrice !== false, cfg.showFlashPrice !== false)}</span>
                {cfg.allowOrder && <button type="button" className="plus" tabIndex={dup ? -1 : undefined} aria-label={`Cho ${title} vào giỏ`} disabled={!p.inStock} onClick={(e) => addCard(p, nav, e.currentTarget.closest('.cn-item')?.querySelector('.pic img') ?? null)}>{Icon.plus(14)}</button>}
              </div>
            </div>
          );
        })}
      </div>
      {loop && (
        <div className="cn-ctrl">
          <button type="button" className="cn-state" onClick={() => setPaused((x) => !x)} aria-pressed={paused}><i className={paused ? 'off' : 'on'} />{paused ? 'Băng chuyền đã dừng' : 'Băng chuyền đang chạy'}</button>
          <div className="cn-arrows">
            <button type="button" aria-label="Món trước" onClick={() => step(-1)}>{Icon.back(16)}</button>
            <button type="button" aria-label={paused ? 'Chạy băng chuyền' : 'Dừng băng chuyền'} onClick={() => setPaused((x) => !x)}>{paused ? <span className="play" /> : <span className="pause" />}</button>
            <button type="button" aria-label="Món tiếp" onClick={() => step(1)}>{Icon.chev(16)}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Giá trên thẻ băng chuyền: giá Flash Sale / giá thường / Liên hệ (theo cấu hình hiện giá). */
function cardPrice(p: ProductCard, showPrice: boolean, showFlash: boolean) {
  if (p.flash) return p.flash.price !== null && showFlash ? vnd(p.flash.price) : 'Giá sốc';
  if (!showPrice || p.price === null || p.price <= 0) return 'Liên hệ';
  return p.variantCount > 1 && p.priceMax && p.priceMax > p.price ? `từ ${vnd(p.price)}` : vnd(p.price);
}

/** Bàn quầy dưới băng chuyền: lời mời · giỏ lưới (thả món vào) · quầy thu ngân (tổng tiền, thanh toán). */
function CounterDesk() {
  const { cfg } = useShop();
  const nav = useNavigate();
  const { items, lines, count, total } = useCartTotal();
  /** bấm Thanh toán: máy tính tiền in phiếu tạm tính (giờ in) */
  const [slip, setSlip] = useState<Date | null>(null);
  const tel = telLink(cfg.hotline);
  const zalo = zaloLink(cfg.zalo);
  return (
    <div className="cn-desk">
      <div className="cn-invite">
        <span className="cn-no">01 / Quầy hàng</span>
        <h2>Chọn món cho riêng bạn.</h2>
        <p>{cfg.allowOrder ? (COARSE() ? 'Chạm vào món để xem chi tiết. Chạm giữ một món rồi kéo xuống giỏ, hoặc bấm nút + trên thẻ giá.' : 'Bấm vào món để xem chi tiết. Kéo món thả vào giỏ, hoặc bấm nút + trên thẻ giá.') : 'Lướt băng chuyền, chạm để xem chi tiết. Gọi hoặc nhắn Zalo để đặt hàng.'}</p>
      </div>
      {cfg.allowOrder ? (
        <>
          <div className="cn-basket">
            <span className="cn-no">02 / Giỏ của bạn</span>
            <Link to="/gio-hang" className="wire" aria-label={`Giỏ hàng: ${count} món`} draggable={false}>
              <span className="inside">{items.slice(-3).map((i) => <Img key={i.variantId} src={i.imageUrl} alt="" />)}</span>
              <WireBasket />
            </Link>
            {/* nhãn nằm dưới giỏ, không che món trong giỏ */}
            <Link to="/gio-hang" className="hint" draggable={false}>{count ? `${count} món trong giỏ` : 'Thả món vào đây'} {Icon.chev(12)}</Link>
          </div>
          <div className="cn-till">
            <span className="cn-no">03 / Quầy thu ngân</span>
            <div className="machine">
              <div className="lcd"><span>Tổng đơn</span><b>{total === null ? 'Liên hệ' : vnd(total)}</b></div>
              <button type="button" className="key" disabled={!count} onClick={() => setSlip(new Date())}>{count ? 'Thanh toán' : 'Chưa có món'} <span aria-hidden="true">↗</span></button>
              <i className="foot" />
            </div>
          </div>
          {slip && count > 0 && (
            <ReceiptModal label="Phiếu tạm tính" onClose={() => setSlip(null)} actions={<>
              <button type="button" className="sh-btn soft" onClick={() => setSlip(null)}>Chọn thêm</button>
              <button type="button" className="sh-btn" onClick={() => { setSlip(null); nav('/gio-hang'); }}>Đặt hàng <span className="arr">↗</span></button>
            </>}>
              <ReceiptPrinter>
                <ReceiptPaper title="Phiếu tạm tính" when={slip} lines={lines} total={total} label="Phiếu tạm tính giỏ hàng">
                  <div className="rc-thanks">Chưa phải hóa đơn · bấm Đặt hàng để điền thông tin nhận hàng<br />Phí giao (nếu có) cửa hàng báo khi gọi xác nhận ♡</div>
                </ReceiptPaper>
              </ReceiptPrinter>
            </ReceiptModal>
          )}
        </>
      ) : (
        <div className="cn-call">
          {tel && <a className="sh-btn" href={tel}>{Icon.phone(18)} Gọi đặt hàng</a>}
          {zalo && <a className="sh-btn ghost" href={zalo} target="_blank" rel="noreferrer">{Icon.chat(18)} Nhắn Zalo</a>}
        </div>
      )}
    </div>
  );
}

/** Giỏ lưới màu hồng (SVG). */
function WireBasket() {
  const cols = Array.from({ length: 13 }, (_, i) => i);
  const rows = Array.from({ length: 5 }, (_, i) => i);
  // thân giỏ hình thang: miệng 16→204, đáy 34→186, cao 48→132
  const x = (t: number, y: number) => { const k = (y - 48) / 84; const l = 16 + 18 * k; const r = 204 - 18 * k; return l + (r - l) * t; };
  return (
    <svg className="basket-svg" viewBox="0 0 220 140" aria-hidden="true">
      <path className="handle" d="M58 48 C58 6, 162 6, 162 48" />
      {cols.map((i) => <line key={`c${i}`} x1={x(i / 12, 48)} y1="48" x2={x(i / 12, 132)} y2="132" />)}
      {rows.map((i) => { const y = 64 + i * 15; return <line key={`r${i}`} x1={x(0, y)} y1={y} x2={x(1, y)} y2={y} />; })}
      <path className="rim" d="M12 48 H208" />
      <path className="base" d="M32 132 H188" />
    </svg>
  );
}

import { Alert, App, Button, Card, Segmented, Switch, Tag } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, CloseOutlined, PictureOutlined, SaveOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { errMsg } from '../../api/client';
import { onlineApi, useShopBelt, type BeltMode, type ShopConfig, type ShopSettingsView } from '../../api/online';
import type { SearchHit } from '../../api/types';
import { ProductSearch } from '../../components/ProductSearch';

const MAX = 40;
const MODES: Array<{ value: BeltMode; label: string }> = [
  { value: 'best', label: 'Bán chạy' },
  { value: 'sale', label: 'Flash Sale' },
  { value: 'manual', label: 'Tự chọn món' },
];
interface Row { id: string; name: string; code?: string; imageUrl: string | null }

/**
 * Bán online → Thiết lập → "Băng chuyền trang chủ" (BR-190): hàng bán chạy (tự động) / chỉ hàng đang Flash Sale / món tự chọn theo thứ tự,
 * tùy chọn đưa món đang Flash Sale lên đầu. Băng chuyền chỉ hiện món còn hàng có ảnh; không còn món nào thì tạm hiện hàng bán chạy.
 */
export function BeltWebCard({ config, onSaved }: { config: ShopConfig; onSaved: (v: ShopSettingsView) => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data: info } = useShopBelt();
  const saved = { mode: config.beltMode ?? 'best', saleFirst: !!config.beltSaleFirst, ids: config.beltProductIds ?? [] };
  const [mode, setMode] = useState<BeltMode>(saved.mode);
  const [saleFirst, setSaleFirst] = useState(saved.saleFirst);
  const [ids, setIds] = useState<string[]>(saved.ids);
  const [picked, setPicked] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const reset = () => { setMode(saved.mode); setSaleFirst(saved.saleFirst); setIds(saved.ids); };
  useEffect(reset, [saved.mode, saved.saleFirst, saved.ids.join()]);
  const dirty = mode !== saved.mode || saleFirst !== saved.saleFirst || ids.join() !== saved.ids.join();
  const chosen = new Map((info?.chosen ?? []).map((c) => [c.id, c]));

  const add = (hit: SearchHit) => {
    const id = hit.product.id;
    if (ids.includes(id)) { message.info('Món này đã có trên băng chuyền'); return; }
    if (ids.length >= MAX) { message.warning(`Băng chuyền tối đa ${MAX} món`); return; }
    setPicked((m) => ({ ...m, [id]: { id, name: hit.product.name, code: hit.product.code, imageUrl: hit.product.imageUrl ?? hit.imageUrl ?? null } }));
    setIds((l) => [...l, id]);
  };
  const move = (i: number, d: -1 | 1) => setIds((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const remove = (id: string) => setIds((l) => l.filter((x) => x !== id));

  const save = async () => {
    setBusy(true);
    try {
      onSaved(await onlineApi.saveSettings({ beltMode: mode, beltSaleFirst: saleFirst, beltProductIds: ids }));
      await qc.invalidateQueries({ queryKey: ['shop-belt'] });
      setPicked({});
      message.success('Đã lưu băng chuyền trang chủ');
    } catch (e) { message.error(errMsg(e)); } finally { setBusy(false); }
  };

  const saleOff = !config.flashSaleEnabled && (mode === 'sale' || saleFirst);
  const cur = info?.current;
  return (
    <Card size="small" className="ol-card ol-belt" title={<>Băng chuyền trang chủ {dirty && <Tag color="orange">Chưa lưu</Tag>}</>}>
      <Segmented block value={mode} options={MODES} onChange={(v) => setMode(v as BeltMode)} />
      <div className="kv-hint ol-belt-hint">
        {mode === 'best' && 'Tự động lấy 16 món bán chạy nhất 90 ngày qua (còn hàng, có ảnh).'}
        {mode === 'sale' && <>Chỉ đưa lên các món đang trong chương trình Flash Sale (còn suất, còn hàng). Khi không có Flash Sale nào đang chạy, băng chuyền tạm hiện hàng bán chạy. {info && <b>Đang có {info.saleCount} món Flash Sale.</b>} <Link to="/online/flash-sales">Quản lý Flash Sale →</Link></>}
        {mode === 'manual' && `Tìm và thêm món, bấm ↑ ↓ để đổi thứ tự (tối đa ${MAX} món). Món hết hàng hoặc chưa có ảnh tạm không lên băng chuyền.`}
      </div>

      {mode !== 'sale' && (
        <div className="ol-toggle ol-belt-toggle">
          <div className="ol-toggle-text">
            <div className="ol-toggle-title"><ThunderboltOutlined style={{ color: '#fa541c' }} /> Món đang Flash Sale lên đầu</div>
            <div className="kv-hint">{saleFirst ? 'Khi có Flash Sale, các món đang giảm giá chạy đầu băng chuyền, sau đó là các món còn lại.' : 'Món đang Flash Sale vẫn hiện nhãn giảm giá, nhưng giữ nguyên vị trí.'}</div>
          </div>
          <Switch checked={saleFirst} onChange={setSaleFirst} />
        </div>
      )}
      {saleOff && <Alert type="warning" showIcon className="ol-belt-alert" message="Flash Sale trên web đang tắt (mục Bật / tắt trên web), nên băng chuyền chưa có món giảm giá." />}

      {mode === 'manual' && (
        <div className="ol-belt-manual">
          <ProductSearch onPick={add} size="middle" placeholder="Thêm món lên băng chuyền (tên, mã, mã vạch)" />
          {ids.length === 0 ? (
            <div className="kv-hint ol-belt-empty">Chưa chọn món nào. Lưu như vậy thì băng chuyền tạm hiện hàng bán chạy.</div>
          ) : (
            <ol className="ol-belt-list">
              {ids.map((id, i) => {
                const c = chosen.get(id);
                const r: Row | undefined = c ?? picked[id];
                return (
                  <li key={id} className={c && !c.shown ? 'off' : ''}>
                    <span className="no">{i + 1}</span>
                    <span className="pic">{r?.imageUrl ? <img src={r.imageUrl} alt="" /> : <PictureOutlined />}</span>
                    <span className="nm">
                      <b>{r?.name ?? 'Món đã chọn'}</b>
                      <span className="tags">
                        {r?.code && <span className="code">{r.code}</span>}
                        {c?.onSale && <Tag color="red" bordered={false}>Đang Flash Sale</Tag>}
                        {c && !c.shown && <Tag color="orange" bordered={false}>Không hiện: {c.hiddenReason}</Tag>}
                        {!c && <Tag bordered={false}>Chưa lưu</Tag>}
                      </span>
                    </span>
                    <span className="act">
                      <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Lên" />
                      <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={i === ids.length - 1} onClick={() => move(i, 1)} aria-label="Xuống" />
                      <Button size="small" type="text" danger icon={<CloseOutlined />} onClick={() => remove(id)} aria-label="Bỏ khỏi băng chuyền" />
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}

      {!dirty && cur && (
        <div className="ol-belt-now">
          <div className="kv-hint">
            Trên web đang hiện <b>{cur.count} món</b>
            {cur.fallback && <Tag color="gold" bordered={false} style={{ marginLeft: 6 }}>{cur.mode === 'sale' ? 'Chưa có Flash Sale – tạm hiện hàng bán chạy' : 'Món đã chọn đều không hiện được – tạm hiện hàng bán chạy'}</Tag>}
          </div>
          <div className="ol-belt-thumbs">
            {cur.items.map((x) => <span key={x.id} title={x.name} className={x.onSale ? 'sale' : ''}>{x.imageUrl ? <img src={x.imageUrl} alt="" /> : <PictureOutlined />}</span>)}
          </div>
        </div>
      )}

      {dirty && (
        <div className="ol-cat-foot">
          <Button onClick={reset}>Hoàn tác</Button>
          <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={save}>Lưu băng chuyền</Button>
        </div>
      )}
    </Card>
  );
}

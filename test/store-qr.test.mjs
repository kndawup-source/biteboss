// Store admin claim QR: rendered locally, decodable, and never sent anywhere.
//
// The real store-admin.js renderQr()/qrLink() functions run against the exact
// qrcodejs file pinned in store-admin.html (SRI-checked) on a pixel-accurate
// fake canvas. The resulting PNG data URL is decoded with ZXing (the decoder
// bundled with html5-qrcode, i.e. the app's own scanner library).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const storeAdmin = read('store-admin.js');
const storeAdminHtml = read('store-admin.html');

const QR_LIB_PATH = 'node_modules/qrcodejs/qrcode.min.js';
const ZXING_PATH = 'node_modules/html5-qrcode/third_party/zxing-js.umd.js';
const TOKEN = 'TOKEN-9f3c2a7e5b1d4c88a0e6';

function blockBetween(source, start, end){
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing block start: ${start}`);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}

// ---------------------------------------------------------------------------
// Pixel-accurate fake canvas (grayscale + alpha) and PNG encode/decode
// ---------------------------------------------------------------------------
function parseColor(value){
  const v = String(value || '').toLowerCase();
  if(v === '#000000' || v === '#000' || v === 'black') return 0;
  if(v === '#ffffff' || v === '#fff' || v === 'white') return 255;
  throw new Error(`unexpected colour ${value}`);
}

class FakeCanvas{
  constructor(){ this.tagName = 'CANVAS'; this._w = 300; this._h = 150; this._alloc(); }
  _alloc(){ this.gray = new Uint8Array(this._w * this._h); this.alpha = new Uint8Array(this._w * this._h); }
  get width(){ return this._w; }
  set width(v){ this._w = Math.max(0, Math.floor(v)); this._alloc(); }
  get height(){ return this._h; }
  set height(v){ this._h = Math.max(0, Math.floor(v)); this._alloc(); }
  getContext(kind){
    if(kind !== '2d') return null;
    const canvas = this;
    return {
      fillStyle:'#000000', strokeStyle:'#000000', lineWidth:1,
      fillRect(x, y, w, h){
        const g = parseColor(this.fillStyle);
        const x0 = Math.max(0, Math.ceil(x - 0.5)), x1 = Math.min(canvas._w, Math.ceil(x + w - 0.5));
        const y0 = Math.max(0, Math.ceil(y - 0.5)), y1 = Math.min(canvas._h, Math.ceil(y + h - 0.5));
        for(let py = y0; py < y1; py++) for(let px = x0; px < x1; px++){
          canvas.gray[py * canvas._w + px] = g; canvas.alpha[py * canvas._w + px] = 255;
        }
      },
      strokeRect(){ parseColor(this.strokeStyle); },
      clearRect(x, y, w, h){
        for(let py = Math.max(0, y); py < Math.min(canvas._h, y + h); py++) for(let px = Math.max(0, x); px < Math.min(canvas._w, x + w); px++){
          canvas.gray[py * canvas._w + px] = 0; canvas.alpha[py * canvas._w + px] = 0;
        }
      },
      drawImage(src, dx, dy){
        assert.ok(src instanceof FakeCanvas, 'drawImage source must be a local canvas');
        for(let sy = 0; sy < src._h; sy++) for(let sx = 0; sx < src._w; sx++){
          const tx = sx + dx, ty = sy + dy;
          if(tx < 0 || ty < 0 || tx >= canvas._w || ty >= canvas._h) continue;
          const i = sy * src._w + sx;
          if(!src.alpha[i]) continue;
          canvas.gray[ty * canvas._w + tx] = src.gray[i]; canvas.alpha[ty * canvas._w + tx] = 255;
        }
      }
    };
  }
  toDataURL(type){
    assert.equal(type, 'image/png');
    return `data:image/png;base64,${encodePng(this._w, this._h, this.gray, this.alpha).toString('base64')}`;
  }
}

function pngChunk(type, data){
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(w, h, gray, alpha){
  const raw = Buffer.alloc(h * (1 + w * 2));
  for(let y = 0; y < h; y++){
    raw[y * (1 + w * 2)] = 0;
    for(let x = 0; x < w; x++){
      const o = y * (1 + w * 2) + 1 + x * 2;
      raw[o] = gray[y * w + x]; raw[o + 1] = alpha[y * w + x];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 4; // gray+alpha
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

function decodePngDataUrl(url){
  assert.match(url, /^data:image\/png;base64,/);
  const buf = Buffer.from(url.slice('data:image/png;base64,'.length), 'base64');
  assert.deepEqual([...buf.subarray(0, 8)], [137,80,78,71,13,10,26,10], 'PNG signature');
  let offset = 8, w = 0, h = 0;
  const idat = [];
  while(offset < buf.length){
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if(type === 'IHDR'){ w = data.readUInt32BE(0); h = data.readUInt32BE(4); assert.equal(data[9], 4); }
    if(type === 'IDAT') idat.push(data);
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const lum = new Uint8ClampedArray(w * h);
  for(let y = 0; y < h; y++) for(let x = 0; x < w; x++){
    const o = y * (1 + w * 2) + 1 + x * 2;
    const a = raw[o + 1] / 255;
    lum[y * w + x] = Math.round(raw[o] * a + 255 * (1 - a)); // composite on white
  }
  return { w, h, lum };
}

function decodeQr({ w, h, lum }){
  const ZXing = require(`../${ZXING_PATH}`);
  const source = new ZXing.RGBLuminanceSource(lum, w, h);
  const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source));
  return new ZXing.QRCodeReader().decode(bitmap).getText();
}

// ---------------------------------------------------------------------------
// Sandbox that runs the real store-admin.js renderQr() and records any egress
// ---------------------------------------------------------------------------
function createSandbox({ withLibrary = true, libraryOverride = null } = {}){
  const egress = [];
  const logs = [];
  const imgSources = [];
  const classes = new Set(['qr-placeholder']);
  const texts = {};
  const makeImg = (record = true) => {
    const img = { tagName:'IMG', style:{}, alt:'', _src:'', onload:null, onerror:null, onabort:null,
      classList:{ add:c => record && classes.add(c), remove:c => record && classes.delete(c), contains:c => classes.has(c) },
      removeAttribute(name){ if(name === 'src') this._src = ''; } };
    Object.defineProperty(img, 'src', {
      get(){ return this._src; },
      set(value){ this._src = String(value); imgSources.push(this._src); if(!this._src.startsWith('data:')) egress.push(['img.src', this._src]); }
    });
    return img;
  };
  const qrImage = makeImg(true);
  const makeDiv = () => {
    const children = [];
    return { tagName:'DIV', style:{}, title:'', children, appendChild(child){ children.push(child); return child; },
      querySelector(sel){ return sel === 'canvas' ? (children.find(c => c instanceof FakeCanvas) || null) : null; } };
  };
  const document = {
    documentElement:{ tagName:'HTML' },
    createElement(tag){
      const t = String(tag).toLowerCase();
      if(t === 'canvas') return new FakeCanvas();
      if(t === 'img') return makeImg(false);
      if(t === 'div') return makeDiv();
      throw new Error(`unexpected element ${tag}`);
    },
    querySelector(sel){ return sel === '#storeQrImage' ? qrImage : null; },
    getElementById(){ return null; }
  };
  const trap = name => (...args) => { egress.push([name, ...args.map(String)]); throw new Error(`${name} blocked`); };
  const sandbox = {
    document,
    navigator:{ userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', sendBeacon:trap('sendBeacon') },
    location:{ origin:'https://biteboss.dasaft.com', pathname:'/store-admin.html', href:'https://biteboss.dasaft.com/store-admin.html' },
    CanvasRenderingContext2D:function CanvasRenderingContext2D(){},
    fetch:trap('fetch'),
    XMLHttpRequest:function(){ egress.push(['XMLHttpRequest']); throw new Error('XHR blocked'); },
    WebSocket:function(){ egress.push(['WebSocket']); throw new Error('WS blocked'); },
    Image:function(){ return makeImg(false); },
    setTimeout:(fn) => { fn(); return 0; },
    console:new Proxy({}, { get:(_, level) => (...args) => logs.push([level, ...args.map(a => String(a?.message ?? a))]) }),
    texts
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  if(withLibrary) vm.runInContext(read(QR_LIB_PATH), sandbox, { filename:QR_LIB_PATH });
  if(libraryOverride) sandbox.QRCode = libraryOverride;
  const qrLink = blockBetween(storeAdmin, '  function qrLink(){', '  function renderQr(){');
  const renderQr = blockBetween(storeAdmin, '  function renderQr(){', '  async function copyQr(){');
  vm.runInContext(`
    const $ = q => document.querySelector(q);
    let activeQr = { token:${JSON.stringify(TOKEN)} };
    function setText(selector, value){ texts[selector] = String(value ?? ""); }
    ${qrLink}
    ${renderQr}
    this.__renderQr = renderQr;
    this.__qrLink = qrLink;
  `, sandbox, { filename:'store-admin.js (renderQr/qrLink)' });
  return { sandbox, qrImage, egress, logs, imgSources, classes, render:() => sandbox.__renderQr(), link:() => sandbox.__qrLink() };
}

// ---------------------------------------------------------------------------
test('the QR library used by store admin is the SRI-pinned qrcodejs file', () => {
  // 1.0.2: served from the committed same-origin copy, same pinned hash.
  const tag = storeAdminHtml.match(/<script src="(\/vendor\/qrcode\.min\.js\?v=[0-9.]+)" integrity="(sha384-[^"]+)" crossorigin="anonymous"[^>]*><\/script>/);
  assert.ok(tag, 'store-admin.html loads the qrcodejs@1.0.0 copy with SRI');
  const servedCopy = `sha384-${createHash('sha384').update(readFileSync(new URL('../vendor/qrcode.min.js', import.meta.url))).digest('base64')}`;
  assert.equal(servedCopy, tag[2], 'served copy matches its SRI hash');
  const actual = `sha384-${createHash('sha384').update(readFileSync(new URL(`../${QR_LIB_PATH}`, import.meta.url))).digest('base64')}`;
  assert.equal(actual, tag[2], 'tested file is byte-identical to the served file');
  assert.match(read('bootstrap.js'), new RegExp(`qrcodejs@1\\.0\\.0/qrcode\\.min\\.js", integrity:"${tag[2].replace(/[+/]/g, m => `\\${m}`)}"`), 'same hash as the main app');
  assert.ok(storeAdminHtml.indexOf('qrcode.min.js') < storeAdminHtml.indexOf('store-admin.js?v='), 'library loads before store-admin.js');
});

test('claim QR is rendered locally and decodes to the exact claim link', () => {
  const qr = createSandbox();
  const link = qr.link();
  assert.equal(link, `https://biteboss.dasaft.com/index.html?claim=${encodeURIComponent(TOKEN)}`);
  qr.render();

  assert.match(qr.qrImage.src, /^data:image\/png;base64,/, 'image is a local data URL');
  assert.ok(!qr.classes.has('qr-error'));
  const pixels = decodePngDataUrl(qr.qrImage.src);
  assert.equal(pixels.w, 672);
  assert.equal(pixels.h, 672);
  assert.equal(decodeQr(pixels), link, 'ZXing decodes the rendered QR to the claim link');
});

test('claim QR keeps a quiet zone of at least four modules', () => {
  const qr = createSandbox();
  qr.render();
  const { w, lum } = decodePngDataUrl(qr.qrImage.src);
  const instance = new qr.sandbox.QRCode(qr.sandbox.document.createElement('div'), { text:qr.link(), width:480, height:480, correctLevel:qr.sandbox.QRCode.CorrectLevel.M });
  const modules = instance._oQRCode.getModuleCount();
  const modulePx = 480 / modules;
  assert.ok(96 >= 4 * modulePx, `96px margin >= 4 modules (${(4 * modulePx).toFixed(1)}px)`);
  for(let y = 0; y < w; y++) for(let x = 0; x < w; x++){
    const inside = x >= 96 && x < 576 && y >= 96 && y < 576;
    if(!inside) assert.equal(lum[y * w + x], 255, `quiet zone pixel ${x},${y} must be white`);
  }
  // Finder pattern corner is dark: the code really sits inside the margin.
  assert.equal(lum[(96 + 2) * w + (96 + 2)], 0);
});

test('rendering the claim QR makes no network request and logs nothing', () => {
  const qr = createSandbox();
  qr.render();
  assert.deepEqual(qr.egress, [], 'no fetch/XHR/beacon/WebSocket/remote image');
  for(const src of qr.imgSources) assert.match(src, /^data:/, 'only data: URLs assigned to images');
  assert.deepEqual(qr.logs, [], 'nothing logged');
});

test('store-admin source contains no external QR service and no token logging', () => {
  for(const host of ['quickchart', 'qrserver', 'chart.googleapis', 'goqr', 'qr-code-generator']){
    assert.doesNotMatch(storeAdmin, new RegExp(host, 'i'), host);
  }
  const renderQr = blockBetween(storeAdmin, '  function renderQr(){', '  async function copyQr(){');
  assert.doesNotMatch(renderQr, /https?:\/\//, 'renderQr builds no remote URL');
  assert.doesNotMatch(renderQr, /console\./, 'renderQr never logs the link');
  assert.doesNotMatch(renderQr, /fetch\(|XMLHttpRequest|sendBeacon/);
  const csp = JSON.parse(read('vercel.json')).headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /img-src[^;]*\bdata:/, 'CSP allows the local data: image');
});

test('without the QR library the image fails closed (no remote fallback, no token leak)', () => {
  const qr = createSandbox({ withLibrary:false });
  qr.render();
  assert.equal(qr.qrImage.src, '', 'no image source');
  assert.ok(qr.classes.has('qr-error'));
  assert.match(qr.qrImage.alt, /copy link/i);
  assert.deepEqual(qr.egress, []);
  assert.deepEqual(qr.logs, []);
  assert.equal(qr.sandbox.texts['#storeQrLink'], qr.link(), 'the link stays available for copying');
});

test('a throwing QR library also fails closed without leaking the token', () => {
  function BrokenQRCode(){ throw new Error(`boom ${TOKEN}`); }
  BrokenQRCode.CorrectLevel = { M:0 };
  const qr = createSandbox({ withLibrary:false, libraryOverride:BrokenQRCode });
  qr.render();
  assert.equal(qr.qrImage.src, '');
  assert.ok(qr.classes.has('qr-error'));
  assert.deepEqual(qr.egress, []);
  assert.ok(!JSON.stringify(qr.logs).includes(TOKEN), 'token not logged');
});

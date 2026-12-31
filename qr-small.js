/* 점령 QR을 가장 단순한 무늬로 그린다. 짧은 주소(대문자·숫자 38자까지)만 다루고, 그 밖에는 null을 돌려준다.
   QR 버전 2(25×25), 오류 복원 M, 영숫자 모드. */
(() => {
  "use strict";
  const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:", SIZE = 25, DATA = 28, EC = 16;

  const exp = new Array(255), log = new Array(256);
  for(let i = 0, x = 1; i < 255; i += 1){ exp[i] = x; log[x] = i; x <<= 1; if(x & 256) x ^= 285; }
  const times = (a, b) => a && b ? exp[(log[a] + log[b]) % 255] : 0;

  function errorCodes(data){
    let poly = [1];
    for(let i = 0; i < EC; i += 1){
      const next = new Array(poly.length + 1).fill(0);
      poly.forEach((value, at) => { next[at] ^= value; next[at + 1] ^= times(value, exp[i]); });
      poly = next;
    }
    const rest = [...data, ...new Array(EC).fill(0)];
    for(let i = 0; i < data.length; i += 1){
      const lead = rest[i];
      if(lead) poly.forEach((value, at) => { rest[i + at] ^= times(value, lead); });
    }
    return rest.slice(data.length);
  }

  function codewords(text){
    let bits = "0010" + text.length.toString(2).padStart(9, "0");
    for(let i = 0; i < text.length; i += 2){
      const first = CHARS.indexOf(text[i]);
      bits += i + 1 < text.length ? (first * 45 + CHARS.indexOf(text[i + 1])).toString(2).padStart(11, "0") : first.toString(2).padStart(6, "0");
    }
    bits += "0".repeat(Math.min(4, DATA * 8 - bits.length));
    bits += "0".repeat((8 - bits.length % 8) % 8);
    const data = bits.match(/.{8}/g).map(byte => parseInt(byte, 2));
    for(let pad = 236; data.length < DATA; pad ^= 253) data.push(pad);
    return [...data, ...errorCodes(data)];
  }

  function blank(){
    const grid = Array.from({ length:SIZE }, () => new Array(SIZE).fill(null));
    const square = (top, left, reach, dark) => {
      for(let r = -reach; r <= reach; r += 1) for(let c = -reach; c <= reach; c += 1){
        const row = top + r, col = left + c;
        if(row >= 0 && col >= 0 && row < SIZE && col < SIZE) grid[row][col] = dark(Math.max(Math.abs(r), Math.abs(c)));
      }
    };
    [[3, 3], [3, SIZE - 4], [SIZE - 4, 3]].forEach(([row, col]) => square(row, col, 4, ring => ring !== 2 && ring !== 4));
    square(18, 18, 2, ring => ring !== 1);
    for(let i = 8; i < SIZE - 8; i += 1) grid[6][i] = grid[i][6] = i % 2 === 0;
    return grid;
  }

  // Both copies of the format bits; called with null first to keep their places free.
  function format(grid, mask){
    let bits = 0;
    if(mask !== null){
      const data = mask; // M is 00
      let rest = data << 10;
      for(let i = 14; i >= 10; i -= 1) if(rest >> i & 1) rest ^= 0x537 << (i - 10);
      bits = (data << 10 | rest) ^ 0x5412;
    }
    for(let i = 0; i < 15; i += 1){
      const dark = Boolean(bits >> i & 1);
      grid[i < 6 ? i : i < 8 ? i + 1 : SIZE - 15 + i][8] = dark;
      grid[8][i < 8 ? SIZE - 1 - i : i < 9 ? 7 : 14 - i] = dark;
    }
    grid[SIZE - 8][8] = true;
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => r * c % 2 + r * c % 3 === 0,
    (r, c) => (r * c % 2 + r * c % 3) % 2 === 0, (r, c) => ((r + c) % 2 + r * c % 3) % 2 === 0
  ];

  function build(words, mask){
    const grid = blank();
    format(grid, null);
    const bits = words.map(word => word.toString(2).padStart(8, "0")).join("");
    let at = 0, up = true;
    for(let right = SIZE - 1; right > 0; right -= 2){
      if(right === 6) right -= 1;
      for(let step = 0; step < SIZE; step += 1){
        const row = up ? SIZE - 1 - step : step;
        for(const col of [right, right - 1]){
          if(grid[row][col] !== null) continue;
          grid[row][col] = (bits[at] === "1") !== MASKS[mask](row, col);
          at += 1;
        }
      }
      up = !up;
    }
    format(grid, mask);
    return grid;
  }

  function penalty(grid){
    let score = 0, dark = 0;
    const lines = [...grid, ...grid.map((_, col) => grid.map(row => row[col]))];
    lines.forEach(line => {
      const text = line.map(Number).join("");
      (text.match(/0{5,}|1{5,}/g) || []).forEach(run => { score += run.length - 2; });
      for(let i = 0; i + 11 <= SIZE; i += 1) if(["10111010000", "00001011101"].includes(text.slice(i, i + 11))) score += 40;
    });
    for(let r = 0; r < SIZE; r += 1) for(let c = 0; c < SIZE; c += 1){
      if(grid[r][c]) dark += 1;
      if(r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3;
    }
    return score + Math.floor(Math.abs(dark * 100 / (SIZE * SIZE) - 50) / 5) * 10;
  }

  function encode(text){
    if(!text || text.length > 38 || [...text].some(char => !CHARS.includes(char))) return null;
    const words = codewords(text);
    const grid = MASKS.map((_, mask) => build(words, mask)).reduce((best, next) => penalty(next) < penalty(best) ? next : best);
    return Object.freeze({ getModuleCount:() => SIZE, isDark:(row, col) => grid[row][col] });
  }

  // Scheme, host and code read the same in capitals, and capitals make the pattern far simpler.
  const forLink = link => /^https:\/\/[^/]+\/q\/[A-Z0-9]{8}$/.test(String(link || "")) ? encode(link.toUpperCase()) : null;

  window.BiteBossQr = Object.freeze({ encode, forLink });
})();

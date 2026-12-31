/* Đổi tọa độ VN-2000 (TM 3°, k = 0.9999) <-> WGS84 kinh độ, vĩ độ; tính ô ảnh vệ tinh (Web Mercator). */
(function (root) {
  'use strict';
  const a = 6378137.0, f = 1 / 298.257223563;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const K0 = 0.9999, FE = 500000, FN = 0;
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const AS2R = Math.PI / (180 * 3600);
  // Tham số tính chuyển VN-2000 -> WGS84 (7 tham số, Thông tư 973/2001/TT-TCĐC), quy ước xoay hệ tọa độ
  // (coordinate frame) như phép EPSG "VN-2000 to WGS 84 (2)"
  const H = { dx: -191.90441429, dy: -39.30318279, dz: -111.45032835, rx: -0.00928836, ry: 0.01975479, rz: -0.00427372, s: 0.252906278 };

  // Kinh tuyến trục từng tỉnh (theo danh sách tỉnh cũ của Thông tư 973/2001)
  const PROVINCES = [
    ['An Giang', 104.75], ['Bà Rịa - Vũng Tàu', 107.75], ['Bắc Giang', 107.0], ['Bắc Kạn', 106.5], ['Bạc Liêu', 105.0],
    ['Bắc Ninh', 105.5], ['Bến Tre', 105.75], ['Bình Định', 108.25], ['Bình Dương', 105.75], ['Bình Phước', 106.25],
    ['Bình Thuận', 108.5], ['Cà Mau', 104.5], ['Cần Thơ', 105.0], ['Cao Bằng', 105.75], ['Đà Nẵng', 107.75],
    ['Đắk Lắk', 108.5], ['Đắk Nông', 108.5], ['Điện Biên', 103.0], ['Đồng Nai', 107.75], ['Đồng Tháp', 105.0],
    ['Gia Lai', 108.5], ['Hà Giang', 105.5], ['Hà Nam', 105.0], ['Hà Nội', 105.0], ['Hà Tĩnh', 105.5],
    ['Hải Dương', 105.5], ['Hải Phòng', 105.75], ['Hậu Giang', 105.0], ['Hòa Bình', 106.0], ['Hưng Yên', 105.5],
    ['Khánh Hòa', 108.25], ['Kiên Giang', 104.5], ['Kon Tum', 107.5], ['Lai Châu', 103.0], ['Lâm Đồng', 107.75],
    ['Lạng Sơn', 107.25], ['Lào Cai', 104.75], ['Long An', 105.75], ['Nam Định', 105.5], ['Nghệ An', 104.75],
    ['Ninh Bình', 105.0], ['Ninh Thuận', 108.25], ['Phú Thọ', 104.75], ['Phú Yên', 108.5], ['Quảng Bình', 106.0],
    ['Quảng Nam', 107.75], ['Quảng Ngãi', 108.0], ['Quảng Ninh', 107.75], ['Quảng Trị', 106.25], ['Sóc Trăng', 105.5],
    ['Sơn La', 104.0], ['Tây Ninh', 105.5], ['Thái Bình', 105.5], ['Thái Nguyên', 106.5], ['Thanh Hóa', 105.0],
    ['Thừa Thiên Huế', 107.0], ['Tiền Giang', 105.75], ['TP Hồ Chí Minh', 105.75], ['Trà Vinh', 105.5], ['Tuyên Quang', 106.0],
    ['Vĩnh Long', 105.5], ['Vĩnh Phúc', 105.0], ['Yên Bái', 104.75]
  ];

  // Cung kinh tuyến
  const e4 = e2 * e2, e6 = e4 * e2;
  const M1 = 1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256, M2 = 3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024,
    M3 = 15 * e4 / 256 + 45 * e6 / 1024, M4 = 35 * e6 / 3072;
  function arc(phi) { return a * (M1 * phi - M2 * Math.sin(2 * phi) + M3 * Math.sin(4 * phi) - M4 * Math.sin(6 * phi)); }

  function tmForward(lat, lon, lon0) {
    const phi = lat * D2R, lam = (lon - lon0) * D2R;
    const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
    const N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c, A = c * lam;
    const M = arc(phi);
    const x = K0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
    const y = K0 * (M + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
    return { E: FE + x, N: FN + y };
  }
  function tmInverse(N, E, lon0) {
    const M = (N - FN) / K0;
    const mu = M / (a * M1);
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const phi1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
      + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
    const s = Math.sin(phi1), c = Math.cos(phi1), t = Math.tan(phi1);
    const C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5);
    const D = (E - FE) / (N1 * K0);
    const phi = phi1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24
      + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
    const lam = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
    return { lat: phi * R2D, lon: lon0 + lam * R2D };
  }

  function geo2xyz(lat, lon, h) {
    const p = lat * D2R, l = lon * D2R, s = Math.sin(p);
    const N = a / Math.sqrt(1 - e2 * s * s);
    return [(N + h) * Math.cos(p) * Math.cos(l), (N + h) * Math.cos(p) * Math.sin(l), (N * (1 - e2) + h) * s];
  }
  function xyz2geo(X, Y, Z) {
    const lon = Math.atan2(Y, X), p = Math.hypot(X, Y);
    let lat = Math.atan2(Z, p * (1 - e2)), h = 0;
    for (let i = 0; i < 6; i++) {
      const s = Math.sin(lat), N = a / Math.sqrt(1 - e2 * s * s);
      h = p / Math.cos(lat) - N;
      lat = Math.atan2(Z, p * (1 - e2 * N / (N + h)));
    }
    return { lat: lat * R2D, lon: lon * R2D, h };
  }
  function helmert(v, sign) {
    const rx = -sign * H.rx * AS2R, ry = -sign * H.ry * AS2R, rz = -sign * H.rz * AS2R, k = 1 + sign * H.s * 1e-6;
    const [x, y, z] = v;
    return [sign * H.dx + k * (x - rz * y + ry * z), sign * H.dy + k * (rz * x + y - rx * z), sign * H.dz + k * (-ry * x + rx * y + z)];
  }

  // VN-2000 (N, E) -> WGS84
  function vnToWgs(N, E, lon0) {
    const g = tmInverse(N, E, lon0);
    const w = xyz2geo(...helmert(geo2xyz(g.lat, g.lon, 0), 1));
    return { lat: w.lat, lon: w.lon };
  }
  // WGS84 -> VN-2000 (N, E)
  function wgsToVn(lat, lon, lon0) {
    const v = xyz2geo(...helmert(geo2xyz(lat, lon, 0), -1));
    return tmForward(v.lat, v.lon, lon0);
  }

  // Web Mercator
  function lonToTileX(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
  function latToTileY(lat, z) { const r = lat * D2R; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z); }
  function tileXToLon(x, z) { return x / Math.pow(2, z) * 360 - 180; }
  function tileYToLat(y, z) { const n = Math.PI - 2 * Math.PI * y / Math.pow(2, z); return R2D * Math.atan(Math.sinh(n)); }

  const api = { PROVINCES, tmForward, tmInverse, vnToWgs, wgsToVn, lonToTileX, latToTileY, tileXToLon, tileYToLat };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GEO = api;
})(typeof self !== 'undefined' ? self : this);

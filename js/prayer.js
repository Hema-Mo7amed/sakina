/* سكينة — حساب مواعيد الصلاة محليًا (بدون إنترنت)
   خوارزمية فلكية معيارية (موضع الشمس + زوايا الفجر والعشاء). */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const fixAngle = a => ((a % 360) + 360) % 360;
  const fixHour = h => ((h % 24) + 24) % 24;

  const METHODS = {
    egypt:   { name: 'الهيئة المصرية العامة للمساحة', fajr: 19.5, isha: 17.5 },
    mwl:     { name: 'رابطة العالم الإسلامي', fajr: 18, isha: 17 },
    umm:     { name: 'أم القرى (مكة)', fajr: 18.5, ishaMin: 90 },
    isna:    { name: 'أمريكا الشمالية (ISNA)', fajr: 15, isha: 15 },
    karachi: { name: 'جامعة العلوم الإسلامية بكراتشي', fajr: 18, isha: 18 },
    dubai:   { name: 'الإمارات (دبي)', fajr: 18.2, isha: 18.2 },
    turkey:  { name: 'تركيا (ديانت)', fajr: 18, isha: 17 }
  };

  const CITIES = [
    { id: 'cairo', name: 'القاهرة', lat: 30.0444, lon: 31.2357, tz: 'Africa/Cairo' },
    { id: 'giza', name: 'الجيزة', lat: 30.0131, lon: 31.2089, tz: 'Africa/Cairo' },
    { id: 'alex', name: 'الإسكندرية', lat: 31.2001, lon: 29.9187, tz: 'Africa/Cairo' },
    { id: 'tanta', name: 'طنطا', lat: 30.7865, lon: 31.0004, tz: 'Africa/Cairo' },
    { id: 'mansoura', name: 'المنصورة', lat: 31.0409, lon: 31.3785, tz: 'Africa/Cairo' },
    { id: 'zagazig', name: 'الزقازيق', lat: 30.5877, lon: 31.5020, tz: 'Africa/Cairo' },
    { id: 'banha', name: 'بنها', lat: 30.4667, lon: 31.1833, tz: 'Africa/Cairo' },
    { id: 'damanhour', name: 'دمنهور', lat: 31.0341, lon: 30.4682, tz: 'Africa/Cairo' },
    { id: 'kafrelshiekh', name: 'كفر الشيخ', lat: 31.1107, lon: 30.9388, tz: 'Africa/Cairo' },
    { id: 'damietta', name: 'دمياط', lat: 31.4165, lon: 31.8133, tz: 'Africa/Cairo' },
    { id: 'portsaid', name: 'بورسعيد', lat: 31.2653, lon: 32.3019, tz: 'Africa/Cairo' },
    { id: 'ismailia', name: 'الإسماعيلية', lat: 30.5965, lon: 32.2715, tz: 'Africa/Cairo' },
    { id: 'suez', name: 'السويس', lat: 29.9668, lon: 32.5498, tz: 'Africa/Cairo' },
    { id: 'sharmsheikh', name: 'شرم الشيخ', lat: 27.9158, lon: 34.3300, tz: 'Africa/Cairo' },
    { id: 'hurghada', name: 'الغردقة', lat: 27.2579, lon: 33.8116, tz: 'Africa/Cairo' },
    { id: 'minya', name: 'المنيا', lat: 28.1099, lon: 30.7503, tz: 'Africa/Cairo' },
    { id: 'assiut', name: 'أسيوط', lat: 27.1809, lon: 31.1837, tz: 'Africa/Cairo' },
    { id: 'sohag', name: 'سوهاج', lat: 26.5591, lon: 31.6957, tz: 'Africa/Cairo' },
    { id: 'qena', name: 'قنا', lat: 26.1551, lon: 32.7160, tz: 'Africa/Cairo' },
    { id: 'luxor', name: 'الأقصر', lat: 25.6872, lon: 32.6396, tz: 'Africa/Cairo' },
    { id: 'aswan', name: 'أسوان', lat: 24.0889, lon: 32.8998, tz: 'Africa/Cairo' },
    { id: 'benisuef', name: 'بني سويف', lat: 29.0661, lon: 31.0994, tz: 'Africa/Cairo' },
    { id: 'fayoum', name: 'الفيوم', lat: 29.3084, lon: 30.8428, tz: 'Africa/Cairo' },
    { id: 'matrouh', name: 'مرسى مطروح', lat: 31.3543, lon: 27.2373, tz: 'Africa/Cairo' },
    { id: 'arish', name: 'العريش', lat: 31.1316, lon: 33.7984, tz: 'Africa/Cairo' },
    { id: 'makkah', name: 'مكة المكرمة', lat: 21.4225, lon: 39.8262, tz: 'Asia/Riyadh' },
    { id: 'madinah', name: 'المدينة المنورة', lat: 24.4672, lon: 39.6111, tz: 'Asia/Riyadh' },
    { id: 'riyadh', name: 'الرياض', lat: 24.7136, lon: 46.6753, tz: 'Asia/Riyadh' },
    { id: 'jeddah', name: 'جدة', lat: 21.4858, lon: 39.1925, tz: 'Asia/Riyadh' },
    { id: 'dubai', name: 'دبي', lat: 25.2048, lon: 55.2708, tz: 'Asia/Dubai' },
    { id: 'abudhabi', name: 'أبوظبي', lat: 24.4539, lon: 54.3773, tz: 'Asia/Dubai' },
    { id: 'doha', name: 'الدوحة', lat: 25.2854, lon: 51.5310, tz: 'Asia/Qatar' },
    { id: 'kuwait', name: 'الكويت', lat: 29.3759, lon: 47.9774, tz: 'Asia/Kuwait' },
    { id: 'manama', name: 'المنامة', lat: 26.2285, lon: 50.5860, tz: 'Asia/Bahrain' },
    { id: 'muscat', name: 'مسقط', lat: 23.5880, lon: 58.3829, tz: 'Asia/Muscat' },
    { id: 'amman', name: 'عمّان', lat: 31.9454, lon: 35.9284, tz: 'Asia/Amman' },
    { id: 'beirut', name: 'بيروت', lat: 33.8938, lon: 35.5018, tz: 'Asia/Beirut' },
    { id: 'baghdad', name: 'بغداد', lat: 33.3152, lon: 44.3661, tz: 'Asia/Baghdad' },
    { id: 'khartoum', name: 'الخرطوم', lat: 15.5007, lon: 32.5599, tz: 'Africa/Khartoum' },
    { id: 'tunis', name: 'تونس', lat: 36.8065, lon: 10.1815, tz: 'Africa/Tunis' },
    { id: 'algiers', name: 'الجزائر', lat: 36.7538, lon: 3.0588, tz: 'Africa/Algiers' },
    { id: 'rabat', name: 'الرباط', lat: 34.0209, lon: -6.8416, tz: 'Africa/Casablanca' },
    { id: 'tripoli', name: 'طرابلس', lat: 32.8872, lon: 13.1913, tz: 'Africa/Tripoli' },
    { id: 'istanbul', name: 'إستانبول', lat: 41.0082, lon: 28.9784, tz: 'Europe/Istanbul' },
    { id: 'london', name: 'لندن', lat: 51.5074, lon: -0.1278, tz: 'Europe/London' },
    { id: 'paris', name: 'باريس', lat: 48.8566, lon: 2.3522, tz: 'Europe/Paris' },
    { id: 'berlin', name: 'برلين', lat: 52.5200, lon: 13.4050, tz: 'Europe/Berlin' },
    { id: 'newyork', name: 'نيويورك', lat: 40.7128, lon: -74.0060, tz: 'America/New_York' },
    { id: 'toronto', name: 'تورونتو', lat: 43.6532, lon: -79.3832, tz: 'America/Toronto' }
  ];

  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }

  function sunPosition(jd) {
    const D = jd - 2451545.0;
    const g = fixAngle(357.529 + 0.98560028 * D);
    const q = fixAngle(280.459 + 0.98564736 * D);
    const L = fixAngle(q + 1.915 * Math.sin(g * D2R) + 0.020 * Math.sin(2 * g * D2R));
    const e = 23.439 - 0.00000036 * D;
    const RA = Math.atan2(Math.cos(e * D2R) * Math.sin(L * D2R), Math.cos(L * D2R)) * R2D / 15;
    const decl = Math.asin(Math.sin(e * D2R) * Math.sin(L * D2R)) * R2D;
    return { decl: decl, eqt: q / 15 - fixHour(RA) };
  }

  function midDay(jd, lon) {
    const p = sunPosition(jd);
    return fixHour(12 - p.eqt) - lon / 15; // UTC hours
  }

  function sunAngleTime(jd, lat, lon, angle, dir) {
    const p = sunPosition(jd);
    const noon = fixHour(12 - p.eqt) - lon / 15;
    const cosH = (-Math.sin(angle * D2R) - Math.sin(p.decl * D2R) * Math.sin(lat * D2R)) /
                 (Math.cos(p.decl * D2R) * Math.cos(lat * D2R));
    if (cosH > 1 || cosH < -1) return null;
    const H = Math.acos(cosH) * R2D / 15;
    return noon + (dir === 'after' ? H : -H);
  }

  function asrTime(jd, lat, lon, factor) {
    const p = sunPosition(jd);
    const angle = -Math.atan(1 / (factor + Math.tan(Math.abs(lat - p.decl) * D2R))) * R2D;
    return sunAngleTime(jd, lat, lon, angle, 'after');
  }

  /* يوم محلي في توقيت المدينة -> أجزاء التاريخ */
  function localDateParts(date, tz) {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const [y, m, d] = fmt.format(date).split('-').map(Number);
    return { y, m, d };
  }

  function toDate(y, m, d, utcHours) {
    const ms = Date.UTC(y, m - 1, d) + utcHours * 3600 * 1000;
    return new Date(ms);
  }

  /* يرجع { fajr, sunrise, dhuhr, asr, maghrib, isha } كـ Date */
  function timesFor(date, opts) {
    const o = opts || {};
    const city = o.city || CITIES[0];
    const method = METHODS[o.method] || METHODS.egypt;
    const asrFactor = o.madhab === 'hanafi' ? 2 : 1;
    const { y, m, d } = localDateParts(date, city.tz);
    const jd = julian(y, m, d) - city.lon / (15 * 24);
    const lat = city.lat, lon = city.lon;

    const dhuhr = midDay(jd, lon);
    const fajr = sunAngleTime(jd, lat, lon, method.fajr, 'before');
    const sunrise = sunAngleTime(jd, lat, lon, 0.833, 'before');
    const asr = asrTime(jd, lat, lon, asrFactor);
    const maghrib = sunAngleTime(jd, lat, lon, 0.833, 'after');
    let isha;
    if (method.ishaMin) isha = maghrib + method.ishaMin / 60;
    else isha = sunAngleTime(jd, lat, lon, method.isha, 'after');

    return {
      fajr: fajr == null ? null : toDate(y, m, d, fajr),
      sunrise: sunrise == null ? null : toDate(y, m, d, sunrise),
      dhuhr: toDate(y, m, d, dhuhr),
      asr: asr == null ? null : toDate(y, m, d, asr),
      maghrib: maghrib == null ? null : toDate(y, m, d, maghrib),
      isha: isha == null ? null : toDate(y, m, d, isha)
    };
  }

  const ORDER = [
    { key: 'fajr', label: 'الفجر' },
    { key: 'sunrise', label: 'الشروق' },
    { key: 'dhuhr', label: 'الظهر' },
    { key: 'asr', label: 'العصر' },
    { key: 'maghrib', label: 'المغرب' },
    { key: 'isha', label: 'العشاء' }
  ];

  function next(times, now) {
    const seq = ORDER.filter(x => x.key !== 'sunrise').map(x => ({ ...x, at: times[x.key] })).filter(x => x.at);
    for (const x of seq) if (x.at > now) return x;
    return null;
  }

  root.Prayer = { METHODS, CITIES, timesFor, ORDER, next, localDateParts };
})(typeof window !== 'undefined' ? window : globalThis);

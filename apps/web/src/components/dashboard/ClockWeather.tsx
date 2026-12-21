"use client";

import { useEffect, useState } from "react";

const DAY = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
// Hà Nội. Đổi tọa độ này nếu muốn xem thời tiết nơi khác (kho, nhà máy khách).
const LAT = 21.03;
const LON = 105.85;
const URL_WEATHER =
  `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
  "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&timezone=Asia%2FBangkok";

type Current = { code: number; temp: number; feel: number; hum: number; wind: number };

/** Mã thời tiết WMO của Open-Meteo → [biểu tượng, mô tả]. */
function wmo(c: number): [string, string] {
  if (c === 0) return ["☀️", "Trời nắng"];
  if (c <= 2) return ["⛅", "Ít mây"];
  if (c === 3) return ["☁️", "Nhiều mây"];
  if (c <= 48) return ["🌫️", "Sương mù"];
  if (c <= 57) return ["🌦️", "Mưa phùn"];
  if (c <= 67) return ["🌧️", "Mưa"];
  if (c <= 77) return ["❄️", "Lạnh"];
  if (c <= 82) return ["🌧️", "Mưa rào"];
  return ["⛈️", "Dông"];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Đồng hồ + thời tiết gọn ở đầu trang Tổng quan. Không lấy được thời tiết thì chỉ hiện "--°C", không bịa số. */
export function ClockWeather() {
  const [now, setNow] = useState<Date | null>(null);
  const [w, setW] = useState<Current | null>(null);

  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let off = false;
    const load = () =>
      fetch(URL_WEATHER)
        .then((r) => r.json())
        .then((j) => {
          const c = j?.current;
          if (off || !c) return;
          setW({ code: c.weather_code, temp: c.temperature_2m, feel: c.apparent_temperature, hum: c.relative_humidity_2m, wind: c.wind_speed_10m });
        })
        .catch(() => undefined);
    load();
    const t = setInterval(load, 10 * 60 * 1000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);

  const [icon, text] = w ? wmo(w.code) : ["", ""];
  const tip = w
    ? `${text} · cảm giác ${Math.round(w.feel)}° · độ ẩm ${Math.round(w.hum)}% · gió ${Math.round(w.wind)} km/h`
    : "Đang tải thời tiết";

  return (
    <div className="glass-card flex items-center gap-6 px-5 py-4 sm:gap-8" title={tip}>
      <div>
        <p className="font-mono text-3xl font-bold leading-none tracking-tight text-ink tabular-nums sm:text-4xl">
          {now ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : "--:--"}
          <span className="text-lg font-semibold text-muted2">:{now ? pad(now.getSeconds()) : "--"}</span>
        </p>
        <p className="mt-2 text-xs text-muted2">
          {now ? `${DAY[now.getDay()]}, ${now.getDate()} tháng ${now.getMonth() + 1}, ${now.getFullYear()}` : "\u00a0"}
        </p>
      </div>
      <div className="text-center">
        <p className="text-3xl leading-none" aria-hidden="true">{icon || "\u00a0"}</p>
        <p className="mt-1 text-2xl font-bold tracking-tight text-ink">{w ? `${Math.round(w.temp)}°C` : "--°C"}</p>
        <p className="text-[11px] text-muted2">Hà Nội</p>
      </div>
    </div>
  );
}

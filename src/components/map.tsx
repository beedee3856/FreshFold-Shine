"use client";
import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export type Marker = { lat: number; lng: number; label: string; kind: "driver" | "dest" };
/** OpenStreetMap via Leaflet. Only real coordinates are ever plotted. */
export default function MapView({ markers, onPick, height = 280 }: { markers: Marker[]; onPick?: (lat: number, lng: number) => void; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const state = useRef<any>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const fitted = useRef("");
  useEffect(() => {
    let dead = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (dead || !el.current) return;
      if (!state.current) {
        const map = L.map(el.current, { zoomAnimation: false, markerZoomAnimation: false, fadeAnimation: false }).setView([-1.2921, 36.8219], 12);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 19 }).addTo(map);
        map.on("click", (e: any) => pick.current?.(e.latlng.lat, e.latlng.lng));
        state.current = { map, layer: L.layerGroup().addTo(map) };
      }
      const { map, layer } = state.current;
      layer.clearLayers();
      for (const m of markers) {
        L.marker([m.lat, m.lng], { title: m.label, icon: L.divIcon({ className: "", iconSize: [34, 34], iconAnchor: [17, 17], html: `<div style="width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:18px;border:3px solid white;box-shadow:0 2px 8px #0006;background:${m.kind === "driver" ? "#0fa3b1" : "#0b1f3a"}">${m.kind === "driver" ? "🚚" : "🏠"}</div>` }) }).addTo(layer);
      }
      const key = markers.map((m) => m.kind).join();
      if (markers.length && fitted.current !== key) { fitted.current = key; map.fitBounds(L.latLngBounds(markers.map((m) => [m.lat, m.lng])), { padding: [40, 40], maxZoom: 15, animate: false }); }
      else if (markers.length) { const d = markers.find((m) => m.kind === "driver"); if (d && !map.getBounds().contains([d.lat, d.lng])) map.panTo([d.lat, d.lng], { animate: false }); }
    })();
    return () => { dead = true; };
  }, [markers]);
  useEffect(() => () => { state.current?.map.stop().remove(); state.current = null; }, []);
  return <div ref={el} style={{ height }} className="z-0 w-full overflow-hidden rounded-2xl border" aria-label="Map" />;
}

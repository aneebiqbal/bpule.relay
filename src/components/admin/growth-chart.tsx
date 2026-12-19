"use client";

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

export interface TrendPoint {
  date: string;
  visitors: number;
  pageviews: number;
  signups: number;
  activations: number;
}

/** Daily trend. GPU-friendly SVG; empty data renders an honest empty state. */
export function GrowthTrendChart({ data }: { data: TrendPoint[] }) {
  if (data.length === 0) {
    return <p className="py-8 text-center text-[12px] text-stone">No activity in this range.</p>;
  }
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <defs>
            <linearGradient id="growthVisitors" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity={0.28} className="text-cobalt" />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} className="text-cobalt" />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.08} vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
          <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            contentStyle={{
              borderRadius: 12,
              border: "1px solid rgba(0,0,0,0.08)",
              fontSize: 12,
            }}
          />
          <Area
            type="monotone"
            dataKey="visitors"
            stroke="currentColor"
            strokeWidth={1.5}
            fill="url(#growthVisitors)"
            className="text-cobalt"
          />
          <Area
            type="monotone"
            dataKey="signups"
            stroke="currentColor"
            strokeWidth={1.5}
            fill="none"
            className="text-orange"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

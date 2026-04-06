'use client'

import { useEffect, useState, useMemo } from 'react'
import { motion } from 'framer-motion'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import type { FeatureCollection, Geometry } from 'geojson'
import type { GeoPoint } from '@/lib/ingestion/types'

interface Props {
  points: GeoPoint[]
}

const sentimentColor: Record<string, string> = {
  positive: '#34d399',
  neutral: '#7a8ba0',
  negative: '#f0803c',
}

const WIDTH = 1600
const HEIGHT = 700

export function WorldMap({ points }: Props) {
  const [worldData, setWorldData] = useState<FeatureCollection<Geometry> | null>(null)

  useEffect(() => {
    fetch('/geo/world-110m.json')
      .then(r => r.json())
      .then((topo: Topology) => {
        const geo = feature(topo, topo.objects.countries as GeometryCollection)
        setWorldData(geo as FeatureCollection<Geometry>)
      })
      .catch(err => console.warn('[WorldMap] Failed to load topojson:', err))
  }, [])

  const projection = useMemo(
    () =>
      geoNaturalEarth1()
        .translate([WIDTH / 2, HEIGHT / 2 + 30])
        .scale(270),
    []
  )

  const pathGenerator = useMemo(() => geoPath(projection), [projection])

  const maxCount = Math.max(...points.map(p => p.count), 1)

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <filter id="pointGlow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <radialGradient id="halo">
            <stop offset="0%" stopColor="#3b82c8" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#3b82c8" stopOpacity="0" />
          </radialGradient>
          {/* Gradient for ocean */}
          <radialGradient id="oceanGlow" cx="50%" cy="50%">
            <stop offset="0%" stopColor="#0e1a30" stopOpacity="1" />
            <stop offset="100%" stopColor="#060a12" stopOpacity="1" />
          </radialGradient>
        </defs>

        {/* Ocean background */}
        <rect width={WIDTH} height={HEIGHT} fill="url(#oceanGlow)" />

        {/* Faint grid lines */}
        {[-60, -30, 0, 30, 60].map(lat => {
          const coords = projection([0, lat])
          if (!coords) return null
          return (
            <line
              key={`lat${lat}`}
              x1={0} y1={coords[1]}
              x2={WIDTH} y2={coords[1]}
              stroke="#3b82c8" strokeOpacity="0.03" strokeWidth="0.5"
              strokeDasharray="4 8"
            />
          )
        })}

        {/* Country shapes */}
        {worldData &&
          worldData.features.map((feat, i) => (
            <path
              key={i}
              d={pathGenerator(feat) || ''}
              fill="#10203a"
              stroke="#1a3050"
              strokeWidth="0.5"
              strokeOpacity="0.5"
            />
          ))}

        {/* Data points with glow */}
        {points.map((point, i) => {
          const coords = projection([point.lng, point.lat])
          if (!coords) return null
          const [x, y] = coords
          const radius = 16 + (point.count / maxCount) * 40
          const color = sentimentColor[point.sentiment] || '#3b82c8'
          const displayCount =
            point.count >= 1000
              ? `${(point.count / 1000).toFixed(1)}K`
              : String(point.count)

          return (
            <g key={point.id}>
              {/* Large ambient halo */}
              <circle cx={x} cy={y} r={radius * 2.5} fill="url(#halo)" opacity={0.5} />

              {/* Animated pulse */}
              <motion.circle
                cx={x} cy={y} r={radius}
                fill="none" stroke={color} strokeWidth="0.8"
                initial={{ r: radius * 0.8, opacity: 0.3 }}
                animate={{ r: radius * 1.6, opacity: 0 }}
                transition={{ duration: 3.5, repeat: Infinity, delay: i * 0.5, ease: 'easeOut' }}
              />

              {/* Glow disc */}
              <circle cx={x} cy={y} r={radius * 0.6} fill={color} fillOpacity={0.08} />

              {/* Core dot */}
              <motion.circle
                cx={x} cy={y} r={Math.max(5, radius * 0.25)}
                fill={color} fillOpacity={0.85}
                filter="url(#pointGlow)"
                initial={{ opacity: 0, scale: 0 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.4 + i * 0.12, duration: 0.6 }}
              />

              {/* Label */}
              <motion.g
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.6 + i * 0.12, duration: 0.5 }}
              >
                <text
                  x={x} y={y - radius * 0.45 - 16}
                  textAnchor="middle"
                  fill="white" fillOpacity="0.45"
                  fontSize="13" fontWeight="500" letterSpacing="0.5"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  {point.label}
                </text>
                <text
                  x={x} y={y - radius * 0.45 + 2}
                  textAnchor="middle"
                  fill={color} fillOpacity="0.9"
                  fontSize="18" fontWeight="700"
                  fontFamily="system-ui, -apple-system, sans-serif"
                >
                  {displayCount}
                </text>
              </motion.g>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

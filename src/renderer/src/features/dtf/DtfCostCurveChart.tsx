import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { fromMoneyInt } from '@shared/money'
import type { DtfPreviewV2Dto } from '@shared/contracts'

interface Props {
  points: DtfPreviewV2Dto['costCurve']
  title: string
}

export function DtfCostCurveChart({ points, title }: Props) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const chart = echarts.init(el)
    const styles = getComputedStyle(document.documentElement)
    const primary = styles.getPropertyValue('--color-primary').trim() || 'rgb(4, 108, 78)'
    const textColor = styles.getPropertyValue('--color-text').trim() || 'rgb(15, 23, 42)'
    const muted = styles.getPropertyValue('--color-text-muted').trim() || 'rgb(100, 116, 139)'
    const border = styles.getPropertyValue('--color-border').trim() || 'rgb(226, 232, 240)'

    chart.setOption({
      title: {
        text: title,
        right: 8,
        textStyle: { color: textColor, fontSize: 13, fontFamily: 'Cairo, sans-serif' }
      },
      tooltip: { trigger: 'axis' },
      grid: { left: 48, right: 20, top: 40, bottom: 30 },
      xAxis: {
        type: 'category',
        data: points.map((p) => `${p.meters} م`),
        axisLabel: { color: muted },
        axisLine: { lineStyle: { color: border } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: muted },
        splitLine: { lineStyle: { color: border, type: 'dashed' } }
      },
      series: [
        {
          name: 'تكلفة المتر',
          type: 'line',
          smooth: true,
          data: points.map((p) =>
            p.costPerMeterInt !== null ? Number(fromMoneyInt(p.costPerMeterInt).toFixed(2)) : 0
          ),
          itemStyle: { color: primary },
          lineStyle: { width: 3, color: primary },
          areaStyle: { opacity: 0.12, color: primary }
        }
      ]
    })

    const obs = new ResizeObserver(() => chart.resize())
    obs.observe(el)
    return () => {
      obs.disconnect()
      chart.dispose()
    }
  }, [points, title])

  return <div ref={ref} className="w-full h-56" />
}

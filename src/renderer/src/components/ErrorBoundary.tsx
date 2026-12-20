import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, FileText, RefreshCw } from 'lucide-react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
  info: string
  logPath: string
}

/**
 * شاشة خطأ مفهومة بدل الشاشة البيضا.
 *
 * أي خطأ في الرسم بيوقف الواجهة كلها ويخلي المستخدم قدام شاشة فاضية في نص الورشة.
 * الحد ده بيمسك الخطأ، بيسجله في ملف السجل المحلي، وبيدي المستخدم سبباً مقروءاً
 * وزرار يفتح السجل وزرار يعيد التحميل بدل ما يقفل البرنامج ويفتحه من الأول.
 * النصوص هنا عربية ثابتة عن قصد: الشاشة لازم تشتغل حتى لو الترجمة نفسها وقعت.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, info: '', logPath: '' }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ info: info.componentStack ?? '' })
    try {
      void window.api.logRendererError({
        message: error.message || String(error),
        stack: `${error.stack ?? ''}\n${info.componentStack ?? ''}`
      })
    } catch {
      // لو حتى تسجيل الخطأ فشل، الشاشة البديلة لازم تظهر برضه.
    }
  }

  private handleOpenLog = async (): Promise<void> => {
    try {
      const res = await window.api.openLogFile()
      this.setState({ logPath: res.path })
    } catch {
      this.setState({ logPath: '' })
    }
  }

  private handleReload = (): void => {
    window.location.reload()
  }

  render(): ReactNode {
    const { error, info, logPath } = this.state
    if (!error) return this.props.children

    return (
      <div className="min-h-screen bg-surface text-text p-6" dir="rtl">
        <div className="max-w-2xl mx-auto mt-10 rounded-xl border border-border bg-surface-subtle p-6 space-y-4">
          <div className="flex items-center gap-2 text-rose-600">
            <AlertTriangle size={22} />
            <h1 className="text-lg font-bold">حصل خطأ في الشاشة</h1>
          </div>
          <p className="text-sm text-text-muted">
            الشغل اللي اتسجل قبل كده محفوظ في قاعدة البيانات. الخطأ ده في العرض بس، وتفاصيله
            اتكتبت في ملف السجل عشان الفني يعرف سببه.
          </p>
          <div className="rounded-lg bg-surface border border-border p-3 text-xs font-mono break-words">
            {error.message || String(error)}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void this.handleOpenLog()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-surface"
            >
              <FileText size={15} />
              افتح ملف السجل
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-sm text-white hover:opacity-90"
            >
              <RefreshCw size={15} />
              إعادة تحميل الشاشة
            </button>
          </div>
          {logPath && (
            <p className="text-xs text-text-muted">ملف السجل: {logPath}</p>
          )}
          {info && (
            <details className="text-xs text-text-muted">
              <summary className="cursor-pointer">مكان الخطأ في الشاشة</summary>
              <pre className="mt-2 whitespace-pre-wrap break-words">{info}</pre>
            </details>
          )}
        </div>
      </div>
    )
  }
}

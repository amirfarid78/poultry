// Top-level error boundary: catches render crashes anywhere in the app and
// shows a diagnosable fallback instead of a blank white screen.
import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  componentStack: string | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, componentStack: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? null });
    // eslint-disable-next-line no-console
    console.error('[MurghMandi] render crash:', error, info.componentStack);
  }

  private handleReload = () => {
    this.setState({ error: null, componentStack: null });
    window.location.reload();
  };

  private handleResetData = () => {
    // Destructive and irreversible: unsynced outbox writes live only in
    // localStorage/IndexedDB, so confirm explicitly before wiping them.
    const confirmed = window.confirm(
      'خبردار! یہ بٹن صرف آخری حل ہے۔\n\n' +
        'فون کا سارا مقامی ڈیٹا مٹ جائے گا۔ جو اندراج ابھی سرور پر نہیں گئے (سنک باقی ہیں) وہ ہمیشہ کے لیے ختم ہو جائیں گے۔\n\n' +
        'پہلے "ایپ دوبارہ چلائیں" والا بٹن آزمائیں۔ کیا آپ واقعی مقامی ڈیٹا مٹانا چاہتے ہیں؟'
    );
    if (!confirmed) return;
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
      indexedDB.databases?.().then((dbs) => {
        dbs.forEach((d) => {
          if (d.name) indexedDB.deleteDatabase(d.name);
        });
      }).catch(() => {});
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  render() {
    const { error, componentStack } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-red-200 shadow-xl p-6 max-w-lg w-full">
          <h2 className="text-lg font-black text-red-700 mb-1" dir="rtl">
            کچھ خرابی آ گئی ہے
          </h2>
          <p className="text-sm text-slate-600 mb-3" dir="rtl">
            سرور پر آپ کا ڈیٹا محفوظ ہے۔ نیچے سبز بٹن دبا کر ایپ دوبارہ چلائیں۔
          </p>
          <button
            onClick={this.handleReload}
            className="w-full px-4 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl text-base mb-3"
          >
            ایپ دوبارہ چلائیں (Reload app)
          </button>
          <pre className="text-[11px] bg-slate-900 text-red-300 rounded-xl p-3 overflow-auto max-h-40 mb-2" dir="ltr">
            {error.name}: {error.message}
          </pre>
          {componentStack && (
            <details className="mb-4">
              <summary className="text-xs font-semibold text-slate-600 cursor-pointer">
                Technical details (for support)
              </summary>
              <pre className="text-[10px] bg-slate-50 text-slate-600 rounded-xl p-3 overflow-auto max-h-40 mt-1 whitespace-pre-wrap" dir="ltr">
                {componentStack}
              </pre>
            </details>
          )}
          <button
            onClick={this.handleResetData}
            className="text-[11px] text-slate-400 underline underline-offset-2 hover:text-red-600"
          >
            مقامی ڈیٹا مٹا کر دوبارہ چلائیں — خبردار: سنک نہ ہوئے اندراج ختم ہو جائیں گے
          </button>
        </div>
      </div>
    );
  }
}

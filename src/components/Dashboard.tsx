import { useEffect, useState } from 'react';
import type { EvalReport } from '../../shared/types';
import { api } from '../lib/api';
import { Modal } from './common';

const percent = (v: number | null | undefined) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const ms = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`);
const METHODS = { bm25: 'BM25', vector: 'Vector', hybrid: 'Hybrid + rerank' } as const;

export function Dashboard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    api.evaluation().then(setReport).catch((e: Error) => setError(e.message));
  }, [open]);

  const run = report?.benchmark;
  return (
    <Modal open={open} title="Evaluation" onClose={onClose} wide>
      {error && <p role="alert" className="text-xs text-red-800">{error}</p>}
      {report && (
        <div className="space-y-5 text-[13px]">
          <section>
            <h3 className="mb-2 font-semibold">Your conversations</h3>
            <dl className="grid grid-cols-2 gap-2">
              <Stat label={`Average response time (${report.usage.answers} answers)`} value={ms(report.usage.responseMs)} />
              <Stat label={`Average retrieval latency (${report.usage.searched} searches)`} value={ms(report.usage.retrievalMs)} />
            </dl>
          </section>

          {!run ? (
            <p className="text-muted">No benchmark has been run yet. Run <code>npm run eval</code> in the project folder.</p>
          ) : (
            <>
              <section>
                <h3 className="mb-2 font-semibold">Retrieval benchmark</h3>
                <table className="w-full text-right tabular-nums">
                  <thead className="text-[11px] text-muted">
                    <tr><th className="text-left font-medium">Method</th>{['Recall@1', 'Recall@3', 'Recall@5', 'MRR', 'Median latency'].map((h) => <th key={h} className="font-medium">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {(Object.keys(METHODS) as (keyof typeof METHODS)[]).map((key) => {
                      const m = run.retrieval[key];
                      return (
                        <tr key={key} className="border-t border-line">
                          <th className="py-1.5 text-left font-medium">{METHODS[key]}</th>
                          <td>{percent(m.recall1)}</td><td>{percent(m.recall3)}</td><td>{percent(m.recall5)}</td>
                          <td>{m.mrr.toFixed(3)}</td><td>{ms(m.latencyMs)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>

              {run.answers && (
                <section>
                  <h3 className="mb-2 font-semibold">Answers ({run.model})</h3>
                  <dl className="grid grid-cols-2 gap-2">
                    <Stat label={`Answer accuracy (${run.answers.answerable} questions)`} value={percent(run.answers.accuracy)} />
                    <Stat label={`Citation accuracy (${run.answers.citations} citations)`} value={percent(run.answers.citationAccuracy)} />
                    <Stat label={`Unsupported questions rejected (${run.answers.unanswerable})`} value={percent(run.answers.rejectionRate)} />
                    <Stat label="Median response time" value={ms(run.answers.responseMs)} />
                  </dl>
                </section>
              )}
              <p className="text-[11px] text-muted">
                Measured {new Date(run.ranAt).toLocaleString()} on the labeled set in <code>eval/dataset.json</code> ({run.questions} questions,{' '}
                {run.chunks} passages, fictional documents). These figures describe that set, not your own files.
              </p>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-canvas px-3 py-2">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

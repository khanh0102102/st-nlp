import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, toErrorMessage } from "../../../shared/api/apiError";
import { ConfirmationDialog } from "../../../shared/components/ConfirmationDialog";
import { DataTable, type DataTableColumn } from "../../../shared/components/DataTable";
import { EmptyState } from "../../../shared/components/EmptyState";
import { ErrorState } from "../../../shared/components/ErrorState";
import { LoadingState } from "../../../shared/components/LoadingState";
import { Notification } from "../../../shared/components/Notification";
import { Pagination } from "../../../shared/components/Pagination";
import { useAuth } from "../../auth/AuthContext";
import { adminApi } from "../adminApi";
import type { ModelDetailResponse, ModelHistoryEvent, ModelRegisterRequest, ModelStatus, ModelVersion } from "../adminTypes";
import "./AdminModelRegistryPage.css";

const PAGE_SIZE = 20;
const MAX_POLLS = 8;
const FAMILIES = ["NB", "SVM", "CNN_1D", "LSTM"] as const;
type Action = "approve" | "activate" | "rollback";
const TERMINAL = new Set<ModelStatus>(["ACTIVE", "RETIRED", "REJECTED"]);

function date(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(parsed);
}
function errorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) return "Backend từ chối quyền model.manage. Dữ liệu và thao tác đã bị ẩn.";
  if (error instanceof ApiError && error.status === 409) return "Trạng thái registry đã thay đổi hoặc model chưa đủ điều kiện. Hãy tải lại trước khi thao tác tiếp.";
  return toErrorMessage(error);
}
function jsonObject(value: string, label: string): Record<string, unknown> | undefined {
  if (!value.trim()) return undefined;
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`${label} phải là JSON object.`);
  return parsed as Record<string, unknown>;
}

export function AdminModelRegistryPage() {
  const { csrfToken } = useAuth();
  const [rows, setRows] = useState<ModelVersion[]>([]);
  const [activeModel, setActiveModel] = useState<ModelVersion | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [family, setFamily] = useState("");
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [detail, setDetail] = useState<ModelDetailResponse | null>(null);
  const [history, setHistory] = useState<ModelHistoryEvent[]>([]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registerForm, setRegisterForm] = useState({ model_family: "NB", algorithm_name: "", version_label: "", text_representation: "", preprocessing_version: "", label_schema_version: "", artifact_uri: "", artifact_checksum: "", training_run_id: "", hyperparameters_json: "", metrics_summary_json: "" });
  const [action, setAction] = useState<Action | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const reload = useCallback(() => setRefresh((v) => v + 1), []);
  const active = activeModel ?? rows.find((model) => model.is_active) ?? null;

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let delay = 2500;
    setLoading(true);
    setLoadError(null);
    setStale(rows.length > 0);
    const load = async (): Promise<void> => {
      try {
        const [response, activeResponse] = await Promise.all([
          adminApi.listModels(page, PAGE_SIZE, { status: status || undefined, modelFamily: family || undefined }, controller.signal),
          status === "ACTIVE" ? Promise.resolve(null) : adminApi.listModels(1, 1, { status: "ACTIVE" }, controller.signal)
        ]);
        if (!mounted || controller.signal.aborted) return;
        setRows(response.data); setTotal(response.meta.total); setActiveModel(activeResponse?.data[0] ?? response.data.find((model) => model.is_active) ?? null); setUpdatedAt(new Date().toISOString()); setLoading(false); setDenied(false); setStale(false);
        if (response.data.some((model) => model.status === "APPROVED") && attempts < MAX_POLLS) {
          timer = setTimeout(() => { attempts += 1; void load(); }, delay);
          delay = Math.min(delay * 2, 20000);
        } else if (response.data.some((model) => model.status === "APPROVED")) setStale(true);
      } catch (error) {
        if (!mounted || controller.signal.aborted) return;
        setLoading(false);
        if (error instanceof ApiError && error.status === 403) { setDenied(true); setRows([]); setTotal(0); }
        else { setLoadError(errorText(error)); setStale(rows.length > 0); }
      }
    };
    void load();
    return () => { mounted = false; controller.abort(); if (timer) clearTimeout(timer); };
  }, [page, status, family, refresh]);

  useEffect(() => {
    if (!detail) return undefined;
    const controller = new AbortController();
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let delay = 2500;
    const load = async (): Promise<void> => {
      setDetailLoading(true);
      try {
        const [fresh, events] = await Promise.all([adminApi.getModel(detail.data.id, controller.signal), adminApi.getModelHistory(detail.data.id, controller.signal)]);
        if (!mounted || controller.signal.aborted) return;
        setDetail(fresh); setHistory(events.data); setDetailError(null); setDetailLoading(false);
        if (!TERMINAL.has(fresh.data.status) && attempts < MAX_POLLS) {
          timer = setTimeout(() => { attempts += 1; void load(); }, delay);
          delay = Math.min(delay * 2, 20000);
        }
      } catch (error) {
        if (!mounted || controller.signal.aborted) return;
        setDetailError(errorText(error)); setDetailLoading(false);
      }
    };
    void load();
    return () => { mounted = false; controller.abort(); if (timer) clearTimeout(timer); };
  }, [detail?.data.id, refresh]);

  const openDetail = (model: ModelVersion) => { setDetail({ data: model, metrics: [], approval: { eligible: false, blockers: [], thresholds_configured: false } }); setHistory([]); setDetailError(null); };
  const metrics = useMemo(() => detail?.metrics ?? [], [detail]);
  const columns: readonly DataTableColumn<ModelVersion>[] = [
    { key: "version", header: "Model version", render: (model) => <button className="model-link" type="button" onClick={() => openDetail(model)}><strong>{model.version_label}</strong><small>{model.id}</small></button> },
    { key: "family", header: "Family", render: (model) => `${model.model_family} · ${model.algorithm_name}` },
    { key: "source", header: "Dataset / Training Run", render: (model) => <span>{model.dataset ? `${model.dataset.name} · ${model.dataset.version_label}` : "Dataset chưa được API liên kết"}<small className="model-subline">{model.training_run_id ?? "Không có Training Run"}</small></span> },
    { key: "status", header: "Status", render: (model) => <span className={`model-status model-${model.status.toLowerCase()}`}>{model.status}{model.is_active ? " · ACTIVE hiện tại" : ""}</span> },
    { key: "created", header: "Created", render: (model) => date(model.created_at) }
  ];

  const submitRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setRegisterError(null);
    try {
      if (!csrfToken) throw new Error("Phiên đăng nhập chưa có CSRF token.");
      setRegistering(true);
      const payload: ModelRegisterRequest = { model_family: registerForm.model_family as ModelRegisterRequest["model_family"], algorithm_name: registerForm.algorithm_name.trim(), version_label: registerForm.version_label.trim(), text_representation: registerForm.text_representation.trim(), preprocessing_version: registerForm.preprocessing_version.trim(), label_schema_version: registerForm.label_schema_version.trim(), artifact_uri: registerForm.artifact_uri.trim(), artifact_checksum: registerForm.artifact_checksum.trim(), training_run_id: registerForm.training_run_id.trim() || null, hyperparameters_json: jsonObject(registerForm.hyperparameters_json, "Hyperparameters"), metrics_summary_json: jsonObject(registerForm.metrics_summary_json, "Metrics summary") };
      await adminApi.registerModel(payload, csrfToken); setRegisterOpen(false); setRegisterForm({ model_family: "NB", algorithm_name: "", version_label: "", text_representation: "", preprocessing_version: "", label_schema_version: "", artifact_uri: "", artifact_checksum: "", training_run_id: "", hyperparameters_json: "", metrics_summary_json: "" }); reload();
    } catch (error) { setRegisterError(errorText(error)); }
    finally { setRegistering(false); }
  };

  const submitAction = async () => {
    if (!detail || !action || !csrfToken) return;
    setActing(true); setActionError(null);
    try {
      if (action === "approve") await adminApi.approveModel(detail.data.id, csrfToken);
      else if (action === "activate") await adminApi.activateModel(detail.data.id, active?.id ?? null, csrfToken);
      else await adminApi.rollbackModel(detail.data.id, active?.id ?? null, csrfToken);
      setAction(null); reload();
      const fresh = await adminApi.getModel(detail.data.id);
      const events = await adminApi.getModelHistory(detail.data.id);
      setDetail(fresh); setHistory(events.data);
    } catch (error) { setActionError(errorText(error)); reload(); }
    finally { setActing(false); }
  };

  return <main className="admin-page admin-model-registry">
    <header className="admin-page-header"><div><p className="eyebrow">ADMIN PORTAL / MODEL REGISTRY</p><h1>Quản lý mô hình AI</h1><p>Lifecycle và evaluation metadata được tải từ Model Registry API.</p></div><button className="button button-primary" type="button" onClick={() => setRegisterOpen((v) => !v)} disabled={denied}>Đăng ký model</button></header>
    <section className="admin-panel model-filters" aria-label="Bộ lọc Model Registry">
      <label className="admin-report-filter-field"><span>Status</span><select value={status} onChange={(e) => { setPage(1); setStatus(e.currentTarget.value); }}><option value="">Tất cả</option>{["REGISTERED", "EVALUATED", "APPROVED", "ACTIVE", "RETIRED", "REJECTED"].map((item) => <option key={item}>{item}</option>)}</select></label>
      <label className="admin-report-filter-field"><span>Model family</span><select value={family} onChange={(e) => { setPage(1); setFamily(e.currentTarget.value); }}><option value="">Tất cả</option>{FAMILIES.map((item) => <option key={item}>{item}</option>)}</select></label>
      <button className="button button-secondary" type="button" onClick={reload}>Làm mới</button>{updatedAt ? <span className={stale ? "model-freshness is-stale" : "model-freshness"}>{stale ? "Dữ liệu có thể đã cũ" : `Cập nhật ${date(updatedAt)}`}</span> : null}
    </section>
    {denied ? <ErrorState title="Không có quyền Model Registry" message="Backend từ chối model.manage. Role giao diện không cấp quyền truy cập model." onRetry={reload} /> : null}
    {!denied && loading ? <LoadingState label="Đang tải Model Registry…" /> : null}
    {!denied && !loading && loadError ? <ErrorState title="Không tải được Model Registry" message={loadError} onRetry={reload} /> : null}
    {!denied && !loading && !loadError && rows.length === 0 ? <EmptyState title="Chưa có model version" message="Registry chưa trả model nào theo bộ lọc hiện tại." action={<button className="button button-primary" type="button" onClick={() => setRegisterOpen(true)}>Đăng ký model</button>} /> : null}
    {!denied && !loading && !loadError && rows.length > 0 ? <><DataTable caption="Model versions từ Backend" columns={columns} rows={rows} rowKey={(row) => row.id} /><Pagination currentPage={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} /></> : null}

    {registerOpen && !denied ? <section className="admin-panel model-register" aria-labelledby="model-register-title"><div className="model-heading"><div><p className="eyebrow">MODEL REGISTRY API</p><h2 id="model-register-title">Đăng ký version</h2></div><button className="button button-secondary" type="button" onClick={() => setRegisterOpen(false)} disabled={registering}>Đóng</button></div><p>Artifact URI phải nằm trong registry storage và checksum sẽ được backend xác minh. Đăng ký không đồng nghĩa đánh giá, phê duyệt hoặc kích hoạt.</p>
      <form className="model-form" onSubmit={(e) => void submitRegister(e)}>{(["model_family", "algorithm_name", "version_label", "text_representation", "preprocessing_version", "label_schema_version", "artifact_uri", "artifact_checksum", "training_run_id"] as const).map((key) => <label className="admin-report-filter-field" key={key}><span>{key.replaceAll("_", " ")}{key !== "training_run_id" ? " *" : ""}</span>{key === "model_family" ? <select value={registerForm[key]} onChange={(e) => { const value = e.currentTarget.value; setRegisterForm((f) => ({ ...f, [key]: value })); }}>{FAMILIES.map((x) => <option key={x}>{x}</option>)}</select> : <input required={key !== "training_run_id"} value={registerForm[key]} onChange={(e) => { const value = e.currentTarget.value; setRegisterForm((f) => ({ ...f, [key]: value })); }} />}</label>)}
      {(["hyperparameters_json", "metrics_summary_json"] as const).map((key) => <label className="admin-report-filter-field" key={key}><span>{key.replaceAll("_", " ")} (JSON object)</span><textarea rows={3} value={registerForm[key]} onChange={(e) => { const value = e.currentTarget.value; setRegisterForm((f) => ({ ...f, [key]: value })); }} /></label>)}
      {registerError ? <p className="model-inline-error" role="alert">{registerError}</p> : null}<div className="model-actions"><button className="button button-primary" type="submit" disabled={registering || !csrfToken}>{registering ? "Đang gửi…" : "Đăng ký"}</button></div></form></section> : null}

    {detail ? <section className="admin-panel model-detail" aria-labelledby="model-detail-title"><div className="model-heading"><div><p className="eyebrow">MODEL VERSION DETAIL</p><h2 id="model-detail-title">{detail.data.version_label}</h2></div><button className="button button-secondary" type="button" onClick={() => setDetail(null)}>Đóng chi tiết</button></div>
      {detailLoading ? <p role="status">Đang cập nhật từ API…</p> : null}{detailError ? <Notification tone="error" title="Không cập nhật được chi tiết" message={detailError} /> : null}{actionError ? <Notification tone="error" title="Thao tác không thành công" message={actionError} /> : null}
      <dl className="model-detail-grid"><div><dt>Version / family</dt><dd>{detail.data.version_label} · {detail.data.model_family} · {detail.data.algorithm_name}</dd></div><div><dt>Status</dt><dd>{detail.data.status}{detail.data.is_active ? " · ACTIVE" : ""}</dd></div><div><dt>Dataset / snapshot</dt><dd>{detail.data.dataset ? `${detail.data.dataset.name} · ${detail.data.dataset.version_label} (${detail.data.dataset.status})` : "API không liên kết Dataset"}<span>{detail.data.dataset_snapshot_sha256 ?? "Snapshot fingerprint chưa có"}</span></dd></div><div><dt>Training run</dt><dd>{detail.data.training_run_id ?? "Chưa liên kết"} · {detail.data.training_run_status ?? "—"}</dd></div><div><dt>Artifact checksum</dt><dd>SHA-256: {detail.data.artifact_checksum}<span>Artifact URI/path được giữ trong registry và ẩn khỏi giao diện.</span></dd></div><div><dt>Preprocessing / taxonomy</dt><dd>{detail.data.preprocessing_version} · {detail.data.label_schema_version}</dd></div><div><dt>Registered / approved by</dt><dd>{detail.data.registered_by ?? "—"} / {detail.data.approved_by ?? "—"}</dd></div><div><dt>Created / approved / active</dt><dd>{date(detail.data.created_at)} / {date(detail.data.approved_at)} / {date(detail.data.activated_at)}</dd></div><div><dt>Score semantics</dt><dd>{detail.data.score_type} · {detail.data.calibration_status}</dd></div></dl>
      <section className="model-subsection"><h3>Metrics đã lưu</h3><p className="model-notice">Score type: {detail.data.score_type}; calibration: {detail.data.calibration_status}. Không so sánh trực tiếp các score khác semantics.</p>{metrics.length ? <DataTable caption="Model evaluation metrics" columns={[{ key: "split", header: "Split", render: (m) => m.data_split }, { key: "name", header: "Metric", render: (m) => `${m.metric_name}${m.averaging ? ` · ${m.averaging}` : ""}` }, { key: "value", header: "Value", render: (m) => m.metric_value }, { key: "support", header: "Support", render: (m) => m.support_count ?? "—" }]} rows={metrics} rowKey={(m) => `${m.data_split}:${m.metric_name}:${m.category_id ?? ""}:${m.averaging ?? ""}`} /> : <p>API chưa lưu/trả metric cho model version này.</p>}</section>
      <section className="model-subsection"><h3>Approval readiness</h3>{detail.approval.thresholds_configured ? <p>Backend trả acceptance policy đã cấu hình.</p> : <p>Numeric acceptance thresholds chưa được cấu hình; UI không tự đặt ngưỡng.</p>}{detail.approval.eligible ? <p>Backend xác nhận model đủ metadata cho approval.</p> : <ul>{detail.approval.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>}</section>
      <section className="model-subsection"><h3>Lifecycle audit events</h3>{history.length ? <ul className="model-history">{history.map((event, index) => <li key={`${event.timestamp ?? ""}-${event.action ?? ""}-${index}`}><strong>{event.action ?? "Event"}</strong><span>{date(event.timestamp ?? null)} · actor {event.actor_id ?? "không có"} · {event.outcome ?? "—"}</span><span>{event.details ? JSON.stringify(event.details) : ""}</span></li>)}</ul> : <p>API không trả lifecycle event.</p>}</section>
      <div className="model-actions">{detail.data.status === "EVALUATED" ? <button className="button button-primary" type="button" onClick={() => setAction("approve")} disabled={!detail.approval.eligible || !csrfToken}>Approve</button> : null}{detail.data.status === "APPROVED" ? <button className="button button-primary" type="button" onClick={() => setAction("activate")} disabled={!csrfToken}>Activate</button> : null}{detail.data.status === "RETIRED" && detail.data.approved_at ? <button className="button button-secondary" type="button" onClick={() => setAction("rollback")} disabled={!csrfToken}>Rollback to this model</button> : null}</div>
    </section> : null}
    <ConfirmationDialog open={Boolean(action)} title={action === "activate" ? "Activate model?" : action === "rollback" ? "Rollback registry?" : "Approve evaluated model?"} message={action === "activate" ? `Model ${detail?.data.version_label} sẽ thành ACTIVE; model ACTIVE hiện tại ${active?.version_label ?? "không có"} sẽ bị retire. Backend sẽ từ chối nếu active version đã đổi.` : action === "rollback" ? `Model đích ${detail?.data.version_label} sẽ thành ACTIVE; model hiện tại ${active?.version_label ?? "không có"} sẽ bị retire.` : "Chỉ tiếp tục khi backend xác nhận trạng thái EVALUATED và evaluation metadata đầy đủ."} confirmLabel={action === "activate" ? "Activate" : action === "rollback" ? "Rollback" : "Approve"} busy={acting} onConfirm={() => void submitAction()} onCancel={() => setAction(null)} />
  </main>;
}

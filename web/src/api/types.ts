export type Health = {
  status: string;
  version: string;
  commit: string;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type ChangePasswordRequest = {
  current_password: string;
  new_password: string;
};

export type Role = 'admin' | 'member';

export type AuthUser = {
  id: number;
  username: string;
  display_name: string;
  job_role: string;
  role: Role;
  must_change_password: boolean;
  onboarding_completed: boolean;
};

export type Account = {
  id: number;
  username: string;
  display_name: string;
  job_role: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
};

export type AccountCreate = {
  username: string;
  display_name: string;
  job_role: string;
  role: Role;
};

export type AccountPatch = {
  display_name?: string;
  job_role?: string;
  role?: Role;
  is_active?: boolean;
};

export type LogoutResponse = {
  ok: boolean;
};

export type ProjectStatus = '进行中' | '后续工作' | '暂停中' | '已完成' | '停止';

export const OWNER_ROLES = [
  '产品经理',
  '产品总监',
  '项目经理',
  '项目经理助理',
  '交付经理',
  '部门经理',
  '结构工程师',
  '硬件开发工程师',
  '嵌入式软件工程师',
  '嵌入式开发工程师',
  'PCB工程师',
  '生产总监',
  '生产经理',
  '品质主管',
  '仓库主管',
] as const;

export type NodeStatus = '未开始' | '进行中' | '已完成' | '不适用';

export type Phase = '立项' | 'EVT' | 'DVT';

export type CurrentStage = Phase | '全部阶段完成';

export function statusLabel(status: string): string {
  return status === '停止' ? '终止' : status;
}

export function stageLabel(stage: string): string {
  return stage === '全部阶段完成' ? '结项' : stage;
}

export type FilterParam = 'running' | 'lagging' | 'due_soon';

export type ProjectFilters = {
  filter?: FilterParam | null;
  stage?: Phase | null;
  status?: ProjectStatus | null;
};

export type PhaseProgress = {
  completed: number;
  applicable: number;
};

export type ProjectRow = {
  id: number;
  project_no: string;
  name: string;
  model: string;
  status: ProjectStatus;
  owner: string;
  owner_role: string;
  owner_account_id: number | null;
  plan_start_date: string | null;
  plan_finish_date: string | null;
  actual_start_date: string | null;
  actual_finish_date: string | null;
  risk_note: string | null;
  next_follow_up: string | null;
  current_stage: CurrentStage;
  progress_pct: number | null;
  lagging_nodes: number;
  phase_progress: Record<Phase, PhaseProgress>;
  node_count: number;
  is_lagging: boolean;
  is_overdue: boolean;
  is_due_soon: boolean;
  created_at: string;
  updated_at: string;
};

export type NodeAttachment = {
  id: number;
  name: string;
  size: number;
  mime: string;
  uploaded_by: string;
  created_at: string;
};

export type ProjectNode = {
  node_no: number;
  name: string;
  phase: Phase;
  owner_role: string;
  owner_name: string;
  owner_account_id: number | null;
  updated_by: string | null;
  status: NodeStatus;
  plan_start_date: string | null;
  plan_date: string | null;
  actual_start_date: string | null;
  actual_date: string | null;
  node_progress?: number | null;
  material_url: string | null;
  reviewer_account_id: number | null;
  reviewer_name: string | null;
  attachments?: NodeAttachment[];
};

export type StatusLog = {
  id: number;
  old_status: ProjectStatus;
  new_status: ProjectStatus;
  operator: string;
  created_at: string;
};

export type ProjectDetail = {
  project: ProjectRow;
  nodes: ProjectNode[];
  status_logs: StatusLog[];
};

export type ProjectPatch = {
  name?: string;
  owner?: string | null;
  owner_role?: string;
  owner_account_id?: number | null;
  status?: ProjectStatus;
  plan_start_date?: string | null;
  plan_finish_date?: string | null;
  risk_note?: string | null;
  next_follow_up?: string | null;
};

export type ProjectCreate = {
  project_no: string;
  name: string;
  model?: string;
  owner?: string;
  owner_role?: string;
  owner_account_id?: number | null;
  status?: ProjectStatus;
  plan_start_date?: string | null;
  plan_finish_date?: string | null;
  next_follow_up?: string | null;
  risk_note?: string | null;
};

export type DeleteResult = {
  deleted_projects: number;
  deleted_nodes: number;
};

export type NodePatch = {
  owner_name?: string | null;
  owner_role?: string;
  owner_account_id?: number | null;
  status?: NodeStatus;
  node_progress?: number | null;
  plan_start_date?: string | null;
  plan_date?: string | null;
  actual_start_date?: string | null;
  actual_date?: string | null;
  material_url?: string | null;
  reviewer_account_id?: number | null;
  reviewer_name?: string | null;
};

export type ImportErrorItem = {
  row: number | null;
  column: string | null;
  field: string | null;
  message: string;
};

export type ImportResult = {
  inserted: number;
  updated: number;
  skipped: number;
  error_rows: number;
  errors: ImportErrorItem[];
};

export type ReportSummary = {
  stats: {
    total: number;
    status_counts: Record<ProjectStatus, number>;
    running: number;
    lagging: number;
    due_soon: number;
  };
  items: ProjectRow[];
};

export type HomeKpis = {
  running_projects: number;
  lagging_projects: number;
  due_soon_nodes: number;
  overdue_nodes: number;
  focus_projects: number;
  focus_lagging: number;
  focus_overdue: number;
  completion_rate: number | null;
  done_projects: number;
  total_projects: number;
};

export type HomeCalendarItem = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  node_owner: string;
  node_owner_role?: string;
  status: NodeStatus;
  overdue_days: number;
};

export type HomeCalendarDay = {
  count: number;
  overdue: number;
  items: HomeCalendarItem[];
};

export type HomeWeekDueItem = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  node_owner: string;
  node_owner_role: string;
  plan_date: string;
  status: NodeStatus;
  overdue_days: number;
};

export type HomeNextNode = {
  node_no: number;
  node_name: string;
  plan_date: string;
  overdue: boolean;
};

export type HomeProjectProgress = {
  project_id: number;
  project_no: string;
  project_name: string;
  status: ProjectStatus;
  risk: boolean;
  progress_pct: number | null;
  owner: string;
  owner_role: string;
  next_node: HomeNextNode | null;
};

export type HomeOverview = {
  today: string;
  kpis: HomeKpis;
  calendar: Record<string, HomeCalendarDay>;
  week_due: HomeWeekDueItem[];
  projects: HomeProjectProgress[];
  overdue_history?: Record<string, { snapshot: boolean; backfilled: boolean }>;
  history_complete_since?: string | null;
};

export type ExportFormat = 'xlsx' | 'csv';

export type ExportResult = {
  blob: Blob;
  filename: string | null;
};

export type ValidationErrorItem = {
  loc: (string | number)[];
  msg: string;
  type: string;
  input?: unknown;
  ctx?: Record<string, unknown>;
};

export type DetailError = {
  detail: string;
};

export type ValidationError = {
  detail: ValidationErrorItem[];
};

export type ApiErrorBody = DetailError | ValidationError | ImportResult | string | null;

export type OperationLogItem = {
  id: string;
  kind: 'node_field' | 'project_status';
  created_at: string;
  operator: string;
  operator_account_id: number | null;
  source: string;
  target_type: 'node' | 'project';
  node_no: number | null;
  target: string;
  field: string;
  field_key: string;
  old_value: string | null;
  new_value: string | null;
  detail?: string | null;
};

export type OperationLogsResponse = {
  items: OperationLogItem[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
};

export type OperationLogEntry = {
  id: number;
  created_at: string;
  operator_name: string;
  operator_account_id: number | null;
  module: string;
  action: string;
  target_type: string;
  target_name: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  detail: string | null;
  source: string | null;
  project_id: number | null;
  node_no: number | null;
  can_jump: boolean;
  jump_project_id: number | null;
  jump_node_no: number | null;
};

export type OperationLogListResponse = {
  items: OperationLogEntry[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
};

export type OperationLogOperator = {
  operator_account_id: number | null;
  operator_name: string;
};

export type OperationLogOperatorsResponse = {
  items: OperationLogOperator[];
};

export type OperationLogExportPayload = {
  target_name: string;
  detail?: string | null;
};

export type OverdueHistorySource = 'snapshot' | 'backfill';

export type OverdueHistoryItem = {
  node_id: number;
  project_id: number;
  start_date: string;
  end_date: string;
  source: OverdueHistorySource;
};

export type OverdueHistoryResponse = {
  items: OverdueHistoryItem[];
  complete_since: string;
  caveat: string;
};

export type HeatmapDayMode = 'history' | 'today' | 'future';

export type HeatmapDayDueItem = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  phase: string | null;
  owner_role: string | null;
  owner_name: string | null;
  status: NodeStatus | null;
  plan_date: string;
  overdue_days: number;
};

export type HeatmapDayOverdueItem = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  phase: string | null;
  owner_role: string | null;
  owner_name: string | null;
  status: NodeStatus | null;
  plan_finish_date: string;
  overdue_days: number;
};

export type HeatmapDayBackfillItem = {
  project_id: number;
  project_no: string;
  project_name: string;
  node_no: number;
  node_name: string;
  phase: string | null;
  owner_role: string | null;
  owner_name: string | null;
  plan_finish_date: string;
  actual_finish_date: string;
  overdue_days: number;
};

export type HeatmapDay = {
  date: string;
  today: string;
  mode: HeatmapDayMode;
  snapshot_state: 'ok' | 'no_snapshot' | null;
  caveat: string;
  due_count: number;
  due_items: HeatmapDayDueItem[];
  overdue_items: HeatmapDayOverdueItem[];
  backfilled_items: HeatmapDayBackfillItem[];
};

export type ReminderType = 'due_soon' | 'today' | 'overdue' | 'node_done' | 'ding' | 'fill_actual';
export type ReminderFilter = 'unread' | 'all';
export type AdvanceDays = 1 | 3 | 7;

export type ReminderItem = {
  id: number;
  type: ReminderType;
  days: number;
  project_id: number;
  project_no: string;
  project_name: string;
  project_model: string;
  node_id: number;
  node_no: number;
  node_name: string;
  phase: string;
  owner_role: string;
  owner_name: string;
  plan_date: string;
  created_at: string;
  read_at: string | null;
  is_read: boolean;
  material_url?: string | null;
  operator_name?: string | null;
  attachment_count?: number | null;
  message?: string | null;
};

export type DingItemInput = {
  project_id: number;
  node_no: number;
};

export type DingRecipient = {
  account_id: number | null;
  name: string;
  job_role: string;
  display: string;
};

export type DingPreviewItem = {
  project_id: number;
  node_no: number;
  project_no: string;
  project_name: string;
  project_model: string;
  node_id: number | null;
  node_name: string;
  phase: string;
  node_status: string;
  plan_date: string | null;
  state: 'due_soon' | 'today' | 'overdue' | 'general' | '';
  state_label: string;
  days: number | null;
  recipient: DingRecipient | null;
  allowed: boolean;
  reason: string | null;
  blocked_message: string | null;
  deliverable: 'both' | 'in_app_only' | 'blocked';
  default_message: string;
  cooldown_minutes: number;
};

export type DingPreviewResponse = {
  sender_name: string;
  today: string;
  items: DingPreviewItem[];
};

export type DingSendItemInput = DingItemInput & {
  message: string;
};

export type DingSendResult = {
  project_id: number;
  node_no: number;
  outcome: 'sent' | 'in_app_only' | 'cooldown' | 'limit' | 'blocked' | 'failed';
  message: string;
  recipient_name: string | null;
  remaining_minutes?: number;
};

export type DingSendResponse = {
  results: DingSendResult[];
  sender_today_count: number;
};

export type ReminderListResponse = {
  items: ReminderItem[];
  total: number;
  has_more: boolean;
};

export type ReminderUnreadCount = {
  unread_count: number;
};

export type ReminderReadResponse = {
  reminder: ReminderItem;
  unread_count: number;
};

export type ReminderReadAllResponse = {
  updated: number;
  unread_count: number;
};

export type ReminderSettings = {
  advance_days: AdvanceDays;
  in_app_enabled: boolean;
};

export type ReminderSettingsPatch = {
  advance_days?: AdvanceDays;
  in_app_enabled?: boolean;
};

export type WorkbenchTodayTodoItem = {
  kind: 'todo';
  key: string;
  todo_id: number;
  time: string | null;
  title: string;
  project_id: number | null;
  project_no: string | null;
  project_name: string | null;
  project_model: string | null;
  node_no: number | null;
  node_name: string | null;
  completed: boolean;
};

export type WorkbenchTodayProjectFollowItem = {
  kind: 'project_follow';
  key: string;
  project_id: number;
  project_no: string;
  project_name: string;
  project_model: string;
  next_follow_up: string | null;
  plan_finish_date: string | null;
};

export type WorkbenchTodayNodeItem = {
  kind: 'node';
  key: string;
  project_id: number;
  project_no: string;
  project_name: string;
  project_model: string;
  node_no: number;
  node_name: string;
  phase: string;
  status: NodeStatus;
};

export type WorkbenchTodayItem =
  | WorkbenchTodayTodoItem
  | WorkbenchTodayProjectFollowItem
  | WorkbenchTodayNodeItem;

export type WorkbenchOverdueTodoItem = WorkbenchTodayTodoItem & {
  due_date: string;
  overdue_days: number;
};

export type WorkbenchOverdueProjectFollowItem = WorkbenchTodayProjectFollowItem & {
  overdue_days: number;
};

export type WorkbenchOverdueNodeItem = WorkbenchTodayNodeItem & {
  plan_date: string;
  overdue_days: number;
};

export type WorkbenchOverdueItem =
  | WorkbenchOverdueTodoItem
  | WorkbenchOverdueProjectFollowItem
  | WorkbenchOverdueNodeItem;

export type TodoPayload = {
  id: number;
  title: string;
  due_date: string | null;
  due_time: string | null;
  project_id: number | null;
  project_no: string | null;
  project_name: string | null;
  project_model: string | null;
  node_no: number | null;
  node_name: string | null;
  completed: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type FollowedProject = ProjectRow & { pinned: boolean };

export type WorkbenchOverview = {
  today: string;
  counts: {
    today: number;
    overdue: number;
    todos: number;
    followed_projects: number;
  };
  today_items: WorkbenchTodayItem[];
  overdue_items: WorkbenchOverdueItem[];
  todos: TodoPayload[];
  followed_projects: FollowedProject[];
};

export type TodoCreatePayload = {
  title: string;
  due_date: string | null;
  due_time: string | null;
  project_id: number | null;
  node_no: number | null;
};

export type TodoPatchPayload = {
  title?: string;
  due_date?: string | null;
  due_time?: string | null;
  project_id?: number | null;
  node_no?: number | null;
  completed?: boolean;
};

export type TodoResponse = { todo: TodoPayload };
export type DeleteTodoResponse = { ok: boolean };

export type WorkbenchFollowItem = {
  project_id: number;
  pinned: boolean;
};

export type WorkbenchFollowsResponse = {
  items: WorkbenchFollowItem[];
};

export type WorkbenchFollowResponse = {
  project_id: number;
  followed: boolean;
  pinned: boolean;
};

export type StaffStatus = 'active' | 'left' | 'disabled';

export type Staff = {
  id: number;
  name: string;
  department: string;
  job_role: string;
  system_role: string | null;
  status: StaffStatus;
  dingtalk_userid: string | null;
  email: string | null;
  account_id: number | null;
  account_username: string | null;
  created_at: string;
  updated_at: string;
};

export type StaffOption = {
  id: number;
  name: string;
  job_role: string;
  system_role: string | null;
  department: string;
  account_id: number | null;
};

export type StaffOptionsResponse = {
  items: StaffOption[];
};

export type StaffFilters = {
  q?: string;
  department?: string;
  job_role?: string;
  status?: StaffStatus;
  page?: number;
  page_size?: number;
};

export type StaffListResponse = {
  items: Staff[];
  total: number;
  page: number;
  page_size: number;
  departments: string[];
  job_roles: string[];
};

export type StaffCreate = {
  name: string;
  department?: string;
  job_role?: string;
  status?: StaffStatus;
  dingtalk_userid?: string;
  email?: string | null;
};

export type StaffPatch = {
  name?: string;
  department?: string;
  job_role?: string;
  status?: StaffStatus;
  email?: string | null;
};

export type StaffImportInvalid = {
  row: number;
  reason: string;
};

export type StaffImportPreview = {
  total: number;
  to_create: number;
  to_update: number;
  to_left: number;
  invalid: StaffImportInvalid[];
};

export type StaffImportResult = {
  created: number;
  updated: number;
  left: number;
  unchanged: number;
  total: number;
  invalid: StaffImportInvalid[];
};

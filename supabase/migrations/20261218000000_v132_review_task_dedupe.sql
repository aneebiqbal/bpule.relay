-- One open REVIEW coaching task per (org, assignee, title). The application
-- checks then inserts, which still races under concurrent manager approvals.
-- Titles carry the message id, so duplicates are always the same task.
create unique index if not exists assigned_tasks_open_review_key
  on assigned_tasks (organization_id, assignee_rep_id, title)
  where kind = 'REVIEW' and status in ('OPEN', 'IN_PROGRESS');

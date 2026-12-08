-- The daily scheduler sends a whole-unit batch. A task-specific token is only for preview.
alter table private.payment_reminder_daily_tokens
  drop constraint payment_reminder_daily_tokens_check,
  add constraint payment_reminder_daily_tokens_task_scope_check
    check (task_id is null or (task_id > 0 and mode = 'simulate'));

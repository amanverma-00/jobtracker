-- Run once in Supabase SQL Editor with pg_cron and pg_net enabled.
-- Scheduling again with the same name updates the job for this user.
select cron.schedule('trackit-due-reminders', '* * * * *', $job$
  select net.http_get(
    url := 'https://jobtracker-1bk8.onrender.com/health',
    timeout_milliseconds := 90000
  )
  where exists (
    select 1 from public.applications
    where "reminderAt" <= now() and "reminderSent" = false
      and ("reminderDispatchedAt" is null
           or "reminderDispatchedAt" < now() - interval '15 minutes')
  );
$job$);

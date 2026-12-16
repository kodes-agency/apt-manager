-- Read-only: lists rows that would break rules from 0010 or the extended guide block type list in 0020, and stays
-- whose time override is not on the booked day (below). Run it against production and staging BEFORE the deploy that
-- carries the migration, for example:
--   psql "$DATABASE_URL" -f scripts/check-constraints.sql
-- No rows back means every rule holds for the old data too. A row back names the rule, the table and the row id (no
-- personal data is selected).
--
-- The two unique rules (guest_check_in_position_uq, guest_one_lead_per_check_in_uq) are built when the migration runs,
-- so a duplicate stops the deploy. The CHECK rules are added NOT VALID: an old row that breaks one does not stop the
-- deploy, but from then on that row cannot be updated at all, even in a column the rule does not name (the nightly
-- purge, "Erase guest data now" and reopening a check-in would fail on it every time). So this is a required step:
-- fix every row listed here before deploying, then check the old rows too with
--   ALTER TABLE <table> VALIDATE CONSTRAINT <rule>;
-- (it does not block writes).
--
-- One check is a rule of the app, not of the database: `stay_override_on_booked_day` lists a stay whose check-in or
-- check-out time override is stored for another Sofia day than the booked one (decision 100: an override moves the
-- time, never the day). Overrides saved before that rule keep their old day for the door window and send ЕСТИ a wrong
-- date. Open each stay listed in the admin and save its times again (they are kept on the booked days, and the form
-- says which day each was stored for), or press "Back to the usual times". A cancelled or purged stay is not listed:
-- it opens no door and goes to ЕСТИ no more. A past stay whose guests are already reported to ЕСТИ can be left.

select 'guest_check_in_position_uq' as rule, 'guest' as "table", check_in_id as row_id,
  'position ' || position || ' is used by ' || count(*) || ' guests' as detail
from guest
group by check_in_id, position
having count(*) > 1

union all
select 'guest_one_lead_per_check_in_uq', 'guest', check_in_id,
  count(*) || ' present guests are marked as the lead'
from guest
where is_lead and purged_at is null
group by check_in_id
having count(*) > 1

union all
select 'stay_dates_check', 'stay', id, 'arrival_on ' || arrival_on || ' is after departure_on ' || departure_on
from stay
where arrival_on > departure_on

union all
select 'access_grant_window_check', 'access_grant', id, 'ends_at is before starts_at'
from access_grant
where ends_at < starts_at

union all
select 'check_in_completed_at_check', 'check_in', id, 'status is completed but completed_at is empty'
from check_in
where status = 'completed' and completed_at is null

union all
select 'guest_link_revoked_reason_check', 'guest_link', id,
  case when revoked_at is null then 'revoke_reason is set but revoked_at is empty'
       else 'revoked_at is set but revoke_reason is empty' end
from guest_link
where (revoked_at is null) <> (revoke_reason is null)

union all
select 'guide_block_type_check', 'guide_block', id, 'unrecognised block type'
from guide_block
where type not in ('text', 'photo', 'steps', 'video', 'checklist', 'info_card', 'link_button', 'arrival', 'door')

union all
select 'registration_void_has_reason_check', 'registration', id, 'status is void but void_reason is empty'
from registration
where status = 'void' and void_reason is null

union all
select 'registration_reported_has_batch_check', 'registration', id, 'status is ' || status || ' but batch_id is empty'
from registration
where status in ('exported', 'submitted') and batch_id is null

union all
select 'stay_override_on_booked_day', 'stay', id,
  'the check-in override is stored for ' || (check_in_at at time zone 'Europe/Sofia')::date || ', booked ' || arrival_on
from stay
where times_overridden and status <> 'cancelled' and purged_at is null
  and (check_in_at at time zone 'Europe/Sofia')::date <> arrival_on

union all
select 'stay_override_on_booked_day', 'stay', id,
  'the check-out override is stored for ' || (check_out_at at time zone 'Europe/Sofia')::date || ', booked ' || departure_on
from stay
where times_overridden and status <> 'cancelled' and purged_at is null
  and (check_out_at at time zone 'Europe/Sofia')::date <> departure_on

order by rule, row_id, detail;

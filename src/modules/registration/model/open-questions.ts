// Every ЕСТИ answer we are still waiting for, as one named constant each, so the answer is a one-line change.
// Questions: O5 (ЕСТИ support email) and P0.5 (the real CSV upload); see docs/roadmap.md and docs/data-model.md.

/**
 * What a room move after export becomes (open question 5, decision 73).
 * 'del_and_new' = DEL for the old place plus NEW for the new one (the documented assumption).
 * 'upd_at_new_place' = one UPD in the new place's file that reuses the old register uin.
 */
export type RoomMoveStrategy = 'del_and_new' | 'upd_at_new_place'
export const ROOM_MOVE_STRATEGY: RoomMoveStrategy = 'del_and_new'

/**
 * What a child with no identity document gets (open question 11, O5; research says "ask the Ministry").
 * 'blank_type_and_number' = empty document type and number, issuing country falls back to the citizenship.
 * 'block' = the row is not made and the admin shows a blocker until the owner decides by hand.
 */
export type ChildWithoutDocumentRule = 'blank_type_and_number' | 'block'
export const CHILD_WITHOUT_DOCUMENT_RULE: ChildWithoutDocumentRule =
  'blank_type_and_number'

/**
 * Which id goes in the `AccomodationRegisterUin` column of UPD and DEL rows (open question 4, P0.5 step 3).
 * 'register_uin' = our own app-generated id (the documented default).
 * 'esti_registration_id' = the id the owner pasted from the portal, when there is one (else our own id).
 */
export type CorrectionIdSource = 'register_uin' | 'esti_registration_id'
export const CORRECTION_ID_SOURCE: CorrectionIdSource = 'register_uin'

/**
 * How the `TouristPackage` column writes "no". The Ministry's interface description for ЕСТИ (13.02.2023, the live
 * file https://www.tourism.government.bg/sites/default/files/documents/2023-02/opisanie_na_interfeysite_za_komunikaciya_s_esti.pdf)
 * defines the column as a flag ("Флаг") whose allowed values are TRUE and FALSE. An earlier guess was 0
 * (review L2-01). Still unproven against the portal itself (P0.5 step 2).
 */
export const TOURIST_PACKAGE_NO = 'FALSE'

/**
 * What "left early" on the guest's own arrival day becomes (review M4; product spec 3.3 "left early (date)" gives
 * UPD rows). OWNER QUESTION: the docs never say what a same-day departure is.
 * 'depart_on_arrival_day' = the entry stays, with the departure on the arrival day at SAME_DAY_CHECK_OUT_TIME. The
 *   guest was accommodated, so the register keeps them (never loses an entry); zero nights for the tourist tax.
 * 'del' = treat it like "did not arrive": a DEL after export, a void before.
 */
export type LeftOnArrivalDayRule = 'depart_on_arrival_day' | 'del'
export const LEFT_ON_ARRIVAL_DAY_RULE: LeftOnArrivalDayRule =
  'depart_on_arrival_day'

/**
 * The check-out time written for a departure on the arrival day: the latest moment of that day, so it is always
 * after the check-in time and never reports less of a stay than there was. OWNER QUESTION, with the rule above.
 */
export const SAME_DAY_CHECK_OUT_TIME = '23:59'

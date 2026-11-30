------------------------- MODULE ReferenceHandoff -------------------------
EXTENDS Naturals, Integers, TLC
CONSTANT Mode
VARIABLES stage, exists, producer, candidate, expires, pin, decision, clock,
          processState, closedAt, visible, linked, managed, commitValid
vars == <<stage, exists, producer, candidate, expires, pin, decision, clock,
          processState, closedAt, visible, linked, managed, commitValid>>
CandidateLive == candidate = "pending" /\ clock < expires
PinRetained == pin /\ (closedAt = -1 \/ clock - closedAt < 2)
Protected == visible \/ linked \/ managed \/ (producer /\ stage # "producing")
             \/ CandidateLive \/ PinRetained
Init ==
  /\ stage = "start" /\ exists = FALSE /\ producer = FALSE
  /\ candidate = "absent" /\ expires = 0 /\ pin = FALSE /\ decision = "pending"
  /\ clock = 0 /\ processState = "live" /\ closedAt = -1
  /\ visible = FALSE /\ linked = FALSE /\ managed = FALSE /\ commitValid = TRUE
StartProduction ==
  /\ stage = "start" /\ stage' = "producing" /\ producer' = TRUE
  /\ UNCHANGED <<exists, candidate, expires, pin, decision, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
FinishFiles ==
  /\ stage = "producing" /\ stage' = "ready" /\ exists' = TRUE
  /\ UNCHANGED <<producer, candidate, expires, pin, decision, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
ReserveCandidate ==
  /\ stage = "ready" /\ exists /\ processState # "dead"
  /\ candidate = "absent" /\ candidate' = "pending" /\ expires' = clock + 1
  /\ stage' = "handed"
  /\ UNCHANGED <<exists, producer, pin, decision, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
ReleaseProducer ==
  /\ producer /\ (stage \in {"handed", "published", "settled"} \/ (Mode = "producer_gap" /\ stage = "ready"))
  /\ producer' = FALSE
  /\ UNCHANGED <<stage, exists, candidate, expires, pin, decision, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
AcceptRequest ==
  /\ decision = "pending" /\ candidate = "pending" /\ decision' = "accepted"
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
CommitCandidate ==
  /\ candidate = "pending"
  /\ (decision = "accepted" \/ Mode = "idle_pin")
  /\ (CandidateLive \/ Mode = "late_commit")
  /\ candidate' = "committed" /\ pin' = TRUE /\ stage' = "settled"
  /\ commitValid' = (CandidateLive /\ exists)
  /\ UNCHANGED <<exists, producer, expires, decision, clock, processState,
       closedAt, visible, linked, managed>>
RejectExpired ==
  /\ candidate = "pending" /\ ~CandidateLive
  /\ candidate' = "expired" /\ stage' = "settled"
  /\ UNCHANGED <<exists, producer, expires, pin, decision, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
CancelCandidate ==
  /\ decision = "pending" /\ candidate = "pending"
  /\ decision' = "cancelled" /\ candidate' = "cancelled" /\ stage' = "settled"
  /\ UNCHANGED <<exists, producer, expires, pin, clock, processState,
       closedAt, visible, linked, managed, commitValid>>
PublishView ==
  /\ exists /\ ~visible /\ stage = "ready" /\ visible' = TRUE
  /\ stage' = "published"
  /\ UNCHANGED <<exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, linked, managed, commitValid>>
PublishLink ==
  /\ visible /\ ~linked /\ linked' = TRUE
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, visible, managed, commitValid>>
WithdrawView ==
  /\ visible /\ stage # "ready" /\ visible' = FALSE
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, linked, managed, commitValid>>
RemoveLink ==
  /\ linked /\ ~visible /\ linked' = FALSE
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, visible, managed, commitValid>>
OpenManagement ==
  /\ exists /\ ~managed /\ managed' = TRUE
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, visible, linked, commitValid>>
FinishManagement ==
  /\ managed /\ managed' = FALSE
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, closedAt, visible, linked, commitValid>>
PauseOrUnknown ==
  /\ processState = "live" /\ processState' \in {"paused", "unknown"}
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, closedAt, visible, linked, managed, commitValid>>
ConfirmExit ==
  /\ processState # "dead" /\ processState' = "dead"
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, closedAt, visible, linked, managed, commitValid>>
CloseSession ==
  /\ closedAt = -1 /\ pin /\ closedAt' = clock
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       clock, processState, visible, linked, managed, commitValid>>
Tick ==
  /\ clock < 4 /\ clock' = clock + 1
  /\ UNCHANGED <<stage, exists, producer, candidate, expires, pin, decision,
       processState, closedAt, visible, linked, managed, commitValid>>
Collect ==
  /\ LET observedClose == IF processState = "dead" /\ closedAt = -1 THEN clock ELSE closedAt
         retainedPin == pin /\
           (IF Mode = "live_pin_ttl" THEN clock < 2
            ELSE IF Mode = "old_activity_window" /\ processState = "dead" THEN clock < 2
            ELSE observedClose = -1 \/ clock - observedClose < 2)
         retained == visible \/ (linked /\ Mode # "omit_link")
           \/ (managed /\ Mode # "omit_operation")
           \/ producer \/ CandidateLive \/ retainedPin
     IN /\ closedAt' = observedClose
        /\ exists' = (exists /\ retained)
  /\ UNCHANGED <<stage, producer, candidate, expires, pin, decision, clock,
       processState, visible, linked, managed, commitValid>>
Idle == UNCHANGED vars
Next == StartProduction \/ FinishFiles \/ ReserveCandidate \/ ReleaseProducer
        \/ AcceptRequest \/ CommitCandidate \/ RejectExpired \/ CancelCandidate
        \/ PublishView \/ PublishLink \/ WithdrawView \/ RemoveLink
        \/ OpenManagement \/ FinishManagement \/ PauseOrUnknown \/ ConfirmExit
        \/ CloseSession \/ Tick \/ Collect \/ Idle
TypeOK ==
  /\ stage \in {"start","producing","ready","handed","published","settled"}
  /\ exists \in BOOLEAN /\ producer \in BOOLEAN /\ pin \in BOOLEAN
  /\ candidate \in {"absent","pending","committed","expired","cancelled"}
  /\ expires \in 0..5 /\ decision \in {"pending","accepted","cancelled"}
  /\ clock \in 0..4 /\ processState \in {"live","paused","unknown","dead"}
  /\ closedAt \in -1..4 /\ visible \in BOOLEAN /\ linked \in BOOLEAN
  /\ managed \in BOOLEAN /\ commitValid \in BOOLEAN
ProtectedContentExists == Protected => exists
ProducerToCandidateHasNoGap == stage = "ready" => exists
AcceptedRequestOwnsPins == pin => decision = "accepted"
ExpiredCandidateCannotCommit == commitValid
=============================================================================

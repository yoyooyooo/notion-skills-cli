------------------------ MODULE LocalDistribution ------------------------
EXTENDS Naturals, Integers, TLC
CONSTANT Mode
VARIABLES root, required, rootGeneration, requiredGeneration, defaultPhase,
          denied, blocked, serving, servingRequired, servingRecord, revoked,
          job, capturedRoot, capturedRequired, capturedRootGeneration,
          capturedRequiredGeneration, rootReady, requiredReady,
          publicationCurrent, publicationComplete, unknownSeen, unknownPreserved,
          link, plan, projectionPhase, projectionCurrent
vars == <<root, required, rootGeneration, requiredGeneration, defaultPhase,
          denied, blocked, serving, servingRequired, servingRecord, revoked,
          job, capturedRoot, capturedRequired, capturedRootGeneration,
          capturedRequiredGeneration, rootReady, requiredReady,
          publicationCurrent, publicationComplete, unknownSeen, unknownPreserved,
          link, plan, projectionPhase, projectionCurrent>>

Eligible == defaultPhase # "off" /\ ~denied /\ ~blocked
View == IF Eligible THEN serving ELSE -1
BasisCurrent == Eligible /\ capturedRoot = root /\ capturedRequired = required
                /\ capturedRootGeneration = rootGeneration
                /\ capturedRequiredGeneration = requiredGeneration
Init ==
  /\ root = 0 /\ required = 0 /\ rootGeneration = 1 /\ requiredGeneration = 1
  /\ defaultPhase = "initial" /\ denied = FALSE /\ blocked = FALSE
  /\ serving = 0 /\ servingRequired = 0 /\ servingRecord = 0 /\ revoked = FALSE
  /\ job = "idle" /\ capturedRoot = -1 /\ capturedRequired = -1
  /\ capturedRootGeneration = 0 /\ capturedRequiredGeneration = 0
  /\ rootReady = FALSE /\ requiredReady = FALSE
  /\ publicationCurrent = TRUE /\ publicationComplete = TRUE
  /\ unknownSeen = FALSE /\ unknownPreserved = TRUE
  /\ link = 0 /\ plan = -1 /\ projectionPhase = "idle" /\ projectionCurrent = TRUE

RootChanges ==
  /\ root = 0 /\ root' = 1 /\ rootGeneration' = rootGeneration + 1
  /\ servingRecord' = IF Mode = "hybrid_metadata" /\ serving # -1 THEN 1 ELSE servingRecord
  /\ UNCHANGED <<required, requiredGeneration, defaultPhase, denied, blocked,
       serving, servingRequired, revoked, job, capturedRoot, capturedRequired,
       capturedRootGeneration, capturedRequiredGeneration, rootReady, requiredReady,
       publicationCurrent, publicationComplete, unknownSeen, unknownPreserved,
       link, plan, projectionPhase, projectionCurrent>>
RequiredChanges ==
  /\ required = 0 /\ required' = 1 /\ requiredGeneration' = requiredGeneration + 1
  /\ UNCHANGED <<root, rootGeneration, defaultPhase, denied, blocked, serving,
       servingRequired, servingRecord, revoked, job, capturedRoot, capturedRequired,
       capturedRootGeneration, capturedRequiredGeneration, rootReady, requiredReady,
       publicationCurrent, publicationComplete, unknownSeen, unknownPreserved,
       link, plan, projectionPhase, projectionCurrent>>
DefaultOff ==
  /\ defaultPhase = "initial" /\ defaultPhase' = "off"
  /\ rootGeneration' = rootGeneration + 1 /\ revoked' = TRUE
  /\ serving' = IF Mode = "retain_revoked" THEN serving ELSE -1
  /\ UNCHANGED <<root, required, requiredGeneration, denied, blocked, servingRequired,
       servingRecord, job, capturedRoot, capturedRequired, capturedRootGeneration,
       capturedRequiredGeneration, rootReady, requiredReady, publicationCurrent,
       publicationComplete, unknownSeen, unknownPreserved, link, plan,
       projectionPhase, projectionCurrent>>
DefaultOn ==
  /\ defaultPhase = "off" /\ defaultPhase' = "requalified"
  /\ rootGeneration' = rootGeneration + 1
  /\ serving' = IF Mode = "retain_revoked" THEN serving ELSE -1
  /\ UNCHANGED <<root, required, requiredGeneration, denied, blocked, servingRequired,
       servingRecord, revoked, job, capturedRoot, capturedRequired, capturedRootGeneration,
       capturedRequiredGeneration, rootReady, requiredReady, publicationCurrent,
       publicationComplete, unknownSeen, unknownPreserved, link, plan,
       projectionPhase, projectionCurrent>>
DenyRequired ==
  /\ ~denied /\ denied' = TRUE /\ requiredGeneration' = requiredGeneration + 1
  /\ serving' = -1 /\ revoked' = TRUE
  /\ UNCHANGED <<root, required, rootGeneration, defaultPhase, blocked, servingRequired,
       servingRecord, job, capturedRoot, capturedRequired, capturedRootGeneration,
       capturedRequiredGeneration, rootReady, requiredReady, publicationCurrent,
       publicationComplete, unknownSeen, unknownPreserved, link, plan,
       projectionPhase, projectionCurrent>>
BlockScope ==
  /\ ~blocked /\ blocked' = TRUE /\ serving' = -1 /\ revoked' = TRUE
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, servingRequired, servingRecord, job, capturedRoot, capturedRequired,
       capturedRootGeneration, capturedRequiredGeneration, rootReady, requiredReady,
       publicationCurrent, publicationComplete, unknownSeen, unknownPreserved,
       link, plan, projectionPhase, projectionCurrent>>
UnknownObservation ==
  /\ ~unknownSeen /\ unknownSeen' = TRUE
  /\ serving' = IF Mode = "unknown_replaces" THEN -1 ELSE serving
  /\ unknownPreserved' = (serving' = serving)
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, servingRequired, servingRecord, revoked, job, capturedRoot,
       capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, requiredReady, publicationCurrent, publicationComplete,
       link, plan, projectionPhase, projectionCurrent>>
StartPreparation ==
  /\ job = "idle" /\ Eligible /\ job' = "preparing"
  /\ capturedRoot' = root /\ capturedRequired' = required
  /\ capturedRootGeneration' = rootGeneration
  /\ capturedRequiredGeneration' = requiredGeneration
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked,
       rootReady, requiredReady, publicationCurrent, publicationComplete,
       unknownSeen, unknownPreserved, link, plan, projectionPhase, projectionCurrent>>
FinishRootFiles ==
  /\ job = "preparing" /\ ~rootReady /\ rootReady' = TRUE
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked, job,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       requiredReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, link, plan, projectionPhase, projectionCurrent>>
FinishRequiredFiles ==
  /\ job = "preparing" /\ ~requiredReady /\ requiredReady' = TRUE
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked, job,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, link, plan, projectionPhase, projectionCurrent>>
PublishServing ==
  /\ job = "preparing" /\ rootReady
  /\ (requiredReady \/ Mode = "entry_only")
  /\ (Eligible \/ Mode = "eligibility")
  /\ ((capturedRoot = root /\ capturedRootGeneration = rootGeneration) \/ Mode = "root_generation")
  /\ ((capturedRequired = required /\ capturedRequiredGeneration = requiredGeneration) \/ Mode = "required_generation")
  /\ job' = "done" /\ serving' = capturedRoot /\ servingRequired' = capturedRequired
  /\ servingRecord' = capturedRoot /\ revoked' = FALSE
  /\ publicationCurrent' = BasisCurrent
  /\ publicationComplete' = (rootReady /\ requiredReady)
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, capturedRoot, capturedRequired, capturedRootGeneration,
       capturedRequiredGeneration, rootReady, requiredReady, unknownSeen,
       unknownPreserved, link, plan, projectionPhase, projectionCurrent>>
RejectPreparation ==
  /\ job = "preparing" /\ ~BasisCurrent /\ job' = "done"
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, requiredReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, link, plan, projectionPhase, projectionCurrent>>
PlanProjection ==
  /\ projectionPhase = "idle" /\ projectionPhase' = "planned" /\ plan' = View
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked, job,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, requiredReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, link, projectionCurrent>>
ApplyProjection ==
  /\ projectionPhase = "planned" /\ (plan = View \/ Mode = "projection_revision")
  /\ projectionPhase' = "done" /\ link' = plan /\ projectionCurrent' = (plan = View)
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked, job,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, requiredReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, plan>>
DiscardProjection ==
  /\ projectionPhase = "planned" /\ plan # View /\ projectionPhase' = "done"
  /\ UNCHANGED <<root, required, rootGeneration, requiredGeneration, defaultPhase,
       denied, blocked, serving, servingRequired, servingRecord, revoked, job,
       capturedRoot, capturedRequired, capturedRootGeneration, capturedRequiredGeneration,
       rootReady, requiredReady, publicationCurrent, publicationComplete, unknownSeen,
       unknownPreserved, link, plan, projectionCurrent>>
Idle == UNCHANGED vars
Next == RootChanges \/ RequiredChanges \/ DefaultOff \/ DefaultOn \/ DenyRequired
        \/ BlockScope \/ UnknownObservation \/ StartPreparation \/ FinishRootFiles
        \/ FinishRequiredFiles \/ PublishServing \/ RejectPreparation
        \/ PlanProjection \/ ApplyProjection \/ DiscardProjection \/ Idle

TypeOK ==
  /\ root \in {0,1} /\ required \in {0,1}
  /\ rootGeneration \in 1..4 /\ requiredGeneration \in 1..3
  /\ defaultPhase \in {"initial", "off", "requalified"}
  /\ denied \in BOOLEAN /\ blocked \in BOOLEAN /\ revoked \in BOOLEAN
  /\ serving \in {-1,0,1} /\ servingRequired \in {-1,0,1} /\ servingRecord \in {-1,0,1}
  /\ job \in {"idle", "preparing", "done"}
  /\ capturedRoot \in {-1,0,1} /\ capturedRequired \in {-1,0,1}
  /\ capturedRootGeneration \in 0..4 /\ capturedRequiredGeneration \in 0..3
  /\ rootReady \in BOOLEAN /\ requiredReady \in BOOLEAN
  /\ publicationCurrent \in BOOLEAN /\ publicationComplete \in BOOLEAN
  /\ unknownSeen \in BOOLEAN /\ unknownPreserved \in BOOLEAN
  /\ link \in {-1,0,1} /\ plan \in {-1,0,1}
  /\ projectionPhase \in {"idle","planned","done"} /\ projectionCurrent \in BOOLEAN
NoLatePublication == publicationCurrent
CompleteGraphBeforeServing == publicationComplete
ServingMetadataMatchesBytes == View = -1 \/ servingRecord = serving
RevocationNeedsNewPublication == (Eligible /\ revoked) => View = -1
UnknownPreservesAcceptedState == unknownPreserved
ProjectionUsesAcceptedRevision == projectionCurrent
=============================================================================

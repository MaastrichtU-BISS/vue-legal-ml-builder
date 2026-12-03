# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
While the version is 0.x, minor releases may contain breaking changes.
Versions 0.1.0 and 0.2.0 were not tagged; their links point at commits
(0.2.0 is the `package.json` bump at `68959e2`). Releases from 0.3.0 on are
tagged `vX.Y.Z`.

## [Unreleased]

### Added

- **Start on "Only the next N" names the queue it was worked out on**
  (BAIGLE #258). `startLlmAnnotation(datasetId, taskIds?, queuePrefix?,
  queueCount?)` sends `queue_prefix` (the next N pending, not held-back text
  instances in queue order, as the estimate took them) and `queue_count` (the
  N chosen) with the request; `useLlmAssist().startJob(datasetId, { queuePrefix,
  queueCount })` passes them on. Every text instance sends neither. The server
  refuses a queue that moved on with `queue_changed` (409); the guide shows
  that as its own message and asks for the cost again.
- **`LlmAgreement.checkable?`** (BAIGLE #267): the pending, not held-back text
  instances that can still be checked. Older servers omit it.

- **Labelling tips on a first visit** (BAIGLE #248). `AnnotationWorkspace`
  opens `LabellingTips` above the labelling area the first time a browser
  shows it: how many text instances to label (at least `SHOW_PER_LABEL` of each
  label and `SHOW_TOTAL` in total before the AI helps, about
  `READY_WARN_BELOW` of each label for a first Model) and how to label well.
  "Got it" closes it for good in that browser (`localStorage` key
  `vmlb:labelling-tips:dismissed`, read and written through
  `readTipsDismissed` / `writeTipsDismissed`, which never throw); the
  "Labelling tips" button above it opens it again.

### Changed

- **Try it's counter says when too few text instances are left to check**
  (BAIGLE #267). With `checkable` below what the sample still needs,
  `agreementLine` says "Only 18 text instances are left to check, fewer than
  the 19 more the check needs, so label the rest one at a time."; with none
  left, "No text instances are left to check, so the check can't finish." A
  Skip reads the counts and the check again.
- **Decision Tree's card says what it is** (BAIGLE #271): a chain of
  yes-or-no questions about the words, with an example and "Simple to explain
  how this kind of Model works" in place of claims to show its reasoning.

- **"Items" are "text instances" on the annotation screens** (BAIGLE #248).
  Every word the student reads in the workspace, the guide, Review labels, the
  Model-led loop and the LLM panel says "text instance" ("Skip this text
  instance (S key)", "Every text instance has a label", "Start labelling 28
  text instances"). Code names, types and API fields are unchanged.
- **Try it says what to do, how many to check and why** (BAIGLE #248). "Check
  the AI against your own labels" is now "See whether the AI labels the way you
  would…", with the number to check from the server's sample and one line on
  why it matters. `agreementLine` always gives the progress in the server's
  numbers ("12 of 30 checked. You agreed with the AI on 10 of them. 18 more to
  check before it can label the rest."), and keeps the count and the threshold
  once the sample is complete.
- **"You agreed with the AI", not "The AI agreed with you"** (BAIGLE #248), in
  Try it's count, the improving state and Do the rest.

### Fixed

- **A key is kept after any refusal but a rejected key** (BAIGLE #263). In
  Connect AI and the LLM panel the key leaves the form once saved or when the
  provider rejects it. A model the provider doesn't list keeps the key and
  puts focus on the model, marked invalid; Connect AI lists the provider's
  models again and, when the refused model isn't among them, leaves the model
  to choose rather than picking one, and Save then asks to choose a model. In
  Connect AI a refused address or a key with a stray character keeps the key
  too, with focus on the field to fix. A key Save sent
  to one address is cleared, not sent on, when the student switches provider
  or address in Connect AI, or changes the Base URL in the LLM panel.
- **Only the newest progress read is shown** (BAIGLE #267). Two quick answers
  in Try it refresh twice; a reply that lands late no longer replaces a newer
  one in the counter or the live region.

- **A job stopped because its AI provider changed says so** (BAIGLE #233).
  legal-ml-core stops a queued job whose AI destination changed (or isn't
  allowed for the Project) before it sends anything, with `code:
  "destination_changed"`, the new `destination` and a plain `error`
  (`LlmJob` gains optional `code` and `destination`). Do the rest now shows a
  failed job's own words before "Labelling stopped after X of N." for any
  failure, not only a provider's limit. Without the guide, the panel keeps a
  failed job's words beside "Allow sending to …" when sending must be allowed
  again. In the guide, the words show on the step the guide lands on
  (Connect AI's prompt to allow the new provider, Try it or Do the rest when
  the job is put aside for a new model), until sending is allowed, a key is
  saved, a new cost is worked out, the AI's labels are accepted or the
  student moves on to another step. Allowing the new provider also puts the
  stopped job aside, so Do the rest doesn't ask for the same consent again;
  the labels it made stay waiting.

- **Do the rest's "Only the next N items" is the next N the annotation view
  serves** (BAIGLE #242). The sample is the first N items still to label in
  queue order; the estimate and the job get those of them the AI hasn't
  answered yet (from the model and prompt version in use), not N items
  further on. When the AI already answered all N, no estimate is asked for
  and the step says so ("The next 2 items already have the AI's answer, so
  it won't label them again. Choose more items."). N now goes up to every
  item still to label. If the items left can't be read when the cost is
  worked out, the step says "Couldn't read the items still to label. Try
  again." instead of estimating every pending item or an old list. Choosing
  other items clears an error about the last choice, and once the item on
  screen moves on (a label saved, or a Skip) the cost is worked out again, so
  Start never sends an old sample. Start is gone while the workspace saves or
  skips, until the next item is on screen, and Start itself reads the items
  left again: if they changed since the cost was worked out (a label saved, a
  Skip, an AI label accepted in Check, also one landing while Start reads),
  it sends nothing and asks for the cost again. While the guide shows, the
  workspace follows the Model-led loop itself and loads the queue's new first
  item when a round reorders it, so the item on screen is the first of the
  next N (not with `hideAnnotation`), and when an LLM seed ends completed,
  provider-limited or out of budget (each puts what it labelled first). When
  the guide reads the items left and the item on screen is one of them but not
  the first, or no item is on screen while items wait, it sends nothing, says
  so, then has the view load the first, and asks for the cost again. A Model-led
  round landing over a skipped item under review leaves it on screen.
  `useAnnotation.loadNext` keeps only the latest reply; an item saved or
  skipped leaves the screen at once, and the latest load puts up the next. When
  that load fails, the workspace says so and offers Try again (and Back to the
  queue for held-back items) instead of empty states counted from before; it
  returns `loadFailed`. A failure
  from a session left behind (another Dataset, a stop) doesn't show.
  `useActiveLearning` returns `stop`; a stop, an unmount or another Dataset
  starts a new session, whose replies and polls alone count, so a late reply
  starts no polling and a late poll never stops a newer one.

## [0.18.0] - 2026-11-27

### Added

- **Free models, and the AI provider's own rate limits** (BAIGLE #225). New,
  optional fields from legal-ml-core, which an older server leaves out:
  `LlmModelOption.free`, `LlmStatus.free_model`, the estimate's `free_model`,
  `provider_daily_limit`, `provider_daily_remaining`, `provider_allowance_shared`
  and `over_provider_limit`, the job status
  `provider_limited` with its `retry_after` and `daily`, and a running job's
  `waiting_seconds`. `LlmRefusalError` gains `daily`, and `LlmErrorCode`
  gains `job_running` (a second Start while a job runs, shown in the server's
  words).
- The model picker tags free models "(free)" (once, when the name already says
  so), and once one is chosen, listed or typed, says: "Free models on
  OpenRouter allow about 20 requests a minute and 50 a day (1,000 a day once
  you've bought $10 of credit)." The server's `free` flag counts for any
  provider; a `:free` id alone only at OpenRouter's address, so another
  provider's `x:free` is just a name.
- Do the rest, and the panel's "Label many items at once", warn when a batch
  is bigger than what the free model has left today: "This free model has about
  {left} of its {limit} requests a day left on OpenRouter, and this batch has
  {n} items. The job will stop when they run out; what's done is kept." On the
  platform's shared key it says the allowance is shared between everyone. It is
  only a warning: Start stays enabled, and only `within_budget` holds it back,
  as before.
- A running job waiting out the provider's per-minute limit says "Waiting up
  to {n}s for the provider's per-minute limit…".
- After the provider's limit stopped a job, the guide offers "Review the {n} AI
  labels" beside Carry on, to accept or check what it kept.
- The demo lists two free models, counts their 50 requests a day (reporting
  what is left), treats `:free` as free only at OpenRouter, and stops a bigger
  job with `provider_limited`, keeping what it made.

### Changed

- **A provider's 429 keeps its code** (`provider_rate_limited`), with
  `retryAfter` and `daily`. With no words from the server, the self-hosted
  adapter names the provider, never this platform's "Too many requests just
  now", and gives a wait over an hour and a half in hours, as that one does. Try it shows the server's words for it instead of "The AI didn't
  answer".
- **A job the provider's limit stopped** (`provider_limited`) ends like a
  failed one that kept its work: the guide says the server's reason and how
  many were kept, and offers Carry on; the panel says how many suggestions were
  made. A job stopped before it made anything says nothing is kept. It is not the shared key's monthly limit, so it never sends the student
  to add a key. An LLM-chosen first batch it stopped stays in random order,
  with its reason.
- **A free model on the shared key is never locked out** by the monthly token
  limit: it is metered but not capped, so a status with `free_model` clears
  the out-of-tokens state and the guide and panel leave out "tokens left this
  month". The server never sends `budget_exhausted` for a free model, so a
  refusal or a job stopped with it still locks: the page's status was stale
  (the shared model was switched to a paid one).
- Do the rest leaves out "your AI provider charges you for these tokens" for a
  free model on the student's own key.
- Try it drops the provider's words once the item is asked again (access back)
  or fails for another reason, so a later failure isn't blamed on the
  provider's limit.
- A `:free` id counts as free only at OpenRouter's https address with no user
  or password in it, as the server checks; the demo flags free models only
  when listing at that address.

## [0.17.1] - 2026-11-27

### Added

- **`getAnnotationLabelCounts(projectId, datasetId)`**, an optional adapter
  method that reads every label's count in one request. The self-hosted
  adapter reads `GET /annotation/projects/<id>/queue/stats?dataset_id=<id>`
  and answers null when the server leaves `label_counts` out or doesn't give
  them by label (BAIGLE #224).

### Fixed

- **The labelling guide counts labels in one request** (BAIGLE #224).
  With `getAnnotationLabelCounts`, it reads the counts once on load and once
  after each saved label, instead of once per label. A Dataset that names
  fewer than two labels still pages its labelled items once on load, since a
  label only on held-out items is in use too. Without it, or on a server that can't count this way, the guide counts
  as before. When a refresh fails, the last counts stay, with "Counts may be
  out of date. They refresh after your next label." until the next one works;
  after too many requests, the note says how long to wait instead, and a guide
  that can't load says it after "Couldn't load your labelling progress.". The
  folded guide on phones marks the counts "may be out of date" too, and the
  note is announced only with the count, not with Try it's or Do the rest's
  updates. A label saved while the counts first load reads them again once
  they have, and a label named like an object property (`constructor`) with
  no items counts 0.
- **Too many requests reads as plain words** (BAIGLE #224). The self-hosted
  adapter turns a 429 without a reason from the server into "Too many requests
  just now. Wait a minute and try again.", or "Try again in N minutes." from
  `Retry-After` (or the body's `retry_after` without one), with `status` and
  `retryAfter` on the error. Review labels shows it as an alert, and shows "Couldn't load the labels. Try again." instead of a bare
  `Request failed:` for other failures.
- **Do the rest holds steady around the AI's labels** (BAIGLE #213). A
  student arriving from Try it who presses Skip on the item its suggestion
  waits for still chooses the items and sees the cost, instead of being
  offered that one suggestion to accept. A job that finishes shows as
  finished only once the labels it made are read, so "Work out the cost" no
  longer flashes before them. Without a list of the items left, an estimate
  that finds nothing more to label goes back to the waiting AI labels, Try
  it's among them, instead of hiding them, and "Let the AI label more first"
  goes. A finished job whose one item is the item on screen offers its label
  instead of the choice of items again. Try again on the sentences alert no
  longer drops the estimate on screen, and an estimate left behind after the
  guide left Do the rest shows neither its cost nor its error, and sends no
  request once its items are listed. A stopped or finished job is dropped
  when a new prompt version is saved, when the model changes even after a
  time with no model, and when it finishes in the same read that brings the
  new model.
- **Focus returns to the title after the last item of Check 10** (BAIGLE
  #213), instead of dropping to the page.
- **An answer whose save reached the server but lost its reply no longer
  leaves the item stuck** (BAIGLE #211). In Try it, a label picked on the
  item over the AI's suggestion that fails to save now makes the guide read
  again what waits, as Accept already did. When that read shows the
  suggestion answered, the item has its label and the next item loads with
  "Your answer was saved", instead of the item staying with "The AI has no
  suggestion for this item." No suggestion is asked for the answered item,
  and a later Reject or hiding the guide keeps the item and its pick.
- **A prompt that fails to load no longer lets an older prompt version's
  waiting suggestion show** in Try it, or be answered by a label picked on
  the item. Only the suggestion the guide asks for, which comes from the
  prompt in use, can show. When the server skips the item because one
  waits already, the guide offers Try again rather than saying the AI has
  no suggestion.
- **Switching to another model no longer sends one extra suggestion
  request**, e.g. when the student's own key replaces a used-up allowance:
  what waits is read before the new status is shown, and both change
  together. A status read overtaken by a newer one changes nothing.

## [0.17.0] - 2026-11-25

### Added

- **The guide's step 5, "Do the rest", has its own words and controls**
  (BAIGLE #196). It defaults to every item still to label, with "Only the
  next N items" as an option (when the adapter lists pending items). "Work
  out the cost" shows "Working out the cost…" while the server counts, then
  reads "About X tokens. You have Y left this month."; with the student's own
  key it says the provider charges for these tokens instead. A job larger
  than what is left is not offered. The estimate and the job always name the
  items: those the AI can still label, that is items still to label with no
  answer yet from the model and prompt version in use, whatever happened to
  it (the server skips any that has one). "Every item still to label" counts
  those, and "the next N" are the next N of them in queue order. "Start
  labelling N items" runs the job, with its progress in the guide's one
  polite live region (the start, then each quarter passed) and a progress
  bar with the exact count.
- **When what is left can't be labelled by the AI** (it already answered on
  each item, e.g. its label was rejected in "Check 10 at random first"), Do
  the rest says "N items are left for you to label" instead of offering an
  estimate. When the item on screen is the only one left, its waiting AI
  label is offered to accept.
- **A job can be left and picked up again.** The guide keeps only the job's
  id per Dataset in browser storage and reads its progress from the server
  on the next visit; a job the server no longer knows (a 404) is forgotten,
  and one that couldn't be read for another reason is still followed. Once a
  job is read as finished or stopped its id is forgotten, so a stopped job
  isn't shown again on a later visit. A failed job shows "Labelling stopped
  after N of M. Those N are kept." as an alert (N kept is the AI labels it
  made), with Carry on, which returns to the choice of items with a new
  estimate, noting the AI labels already waiting are kept.
- **When the AI has finished**, its labels wait: "Accept N AI labels" is the
  only way to make them labels, and N counts only the suggestions the server
  would accept (the passed check's model and prompt version, on one of the
  Dataset's labels). "Check 10 at random first" opens the review screen on
  10 of them picked at random in the browser; "Let the AI label more first"
  returns to the estimate while items the AI can still label remain. N
  leaves out suggestions for items no longer waiting for a label, and the
  live region announces the count the server accepted.
- **The review screen can check the AI's labels.** `LabelReview` takes
  `check` (a list of suggestions): each item shows the AI's label as a kit
  proposal, "The AI's label, not accepted yet", that the student accepts,
  corrects or rejects; one moved past unanswered stays waiting. Focus goes
  to its heading when it opens, and back to the guide's step on "Back to
  the guide".
- **The guide's step 6, "Ready to train"**: the confirmed examples per label,
  a warning naming each label under 50 ("Only 12 “Prohibition” examples.
  Your model may miss this label; 50 or more works better."), and Create
  model as the main button, opening the workspace's `createModelHref`. With
  a label at 0, Create model is disabled and the reason names the label. The
  guide is on it when nothing is left to label, or when every label has 2 or
  more confirmed and the AI can label nothing more with none of its labels
  waiting; with items still unlabelled it says "N items are still
  unlabelled. You can train now, or label them later." While the AI can
  still label items, Do the rest offers "Go to Ready to train" once every
  label has 2 or more confirmed (for that visit; nothing is stored).
- **Back to Connect AI when the AI can't be used.** The shared allowance
  running out (a refusal or a job stopped for it) or the key failing (a
  `credential_unusable` refusal, or the provider refusing the key, in Try it
  or Do the rest) returns the guide to Connect AI with the reason and the key
  form, saying the labels already made are kept. Saving a key again returns
  to where the student was.
- `useLlmAssist` exposes `jobId`, `resumeJob`, `clearJob` and
  `acceptedCount` (how many the last bulk accept made labels, as the server
  counted them). Exported from the guide: `CHECK_SAMPLE`, `READY_WARN_BELOW`,
  `aiLabellable`, `aiLabelsToAccept`, `readySummary`, `readyToTrain`, and
  the types `ReadyLabel`, `ReadySummary` and `RestScope`.

### Changed

- Steps 5 and 6 no longer show today's AI panel inside the guide. Hidden,
  the guide still shows that panel unchanged.
- `LabellingGuide` takes `createModelHref` and emits `check`;
  `AnnotationWorkspace` passes its `createModelHref` and opens the review on
  `check`. In Do the rest the item on screen shows the AI's waiting label as
  a proposal, as the panel did.

### Changed

- **In Do the rest, the item on screen shows only the AI label from the
  prompt version and model in use**, as Try it does since 0.16.0's council
  fixes. An older version's answer is not offered there, so a label picked on
  the item stays the student's own.
- **A new key saved after the provider refused the old one asks the AI again**
  about the item on screen in Try it, instead of showing "The AI didn't
  answer".
- **A job left running is forgotten only when the server says the job is not
  found** (a 404, or "Job not found"), not on another not-found refusal.
- **Rejecting the AI's label on the item in Do the rest updates the step**:
  the guide reads again what waits, so the rejected label is no longer counted
  in "Accept N AI labels" or picked for Check 10 at random.
- **Pressing "Check 10 at random first" again starts the review screen afresh**
  on the new 10, instead of showing a new label beside the old item's text.
- **Leaving Do the rest drops its estimate**, so after Connect AI the cost and
  what is left this month are worked out again for the key in use. A finished
  or stopped job is forgotten when the model changes.
- **The provider refusing the key while saving improved descriptions returns
  to Connect AI**, and an earlier refusal's message is never read as a later
  one's: the guide reads the code and message of the same request.

## [0.16.0] - 2026-11-25

### Added

- **The guide's step 4, "Try it", has its own words and controls** (BAIGLE
  #195). For the item on screen the guide asks the AI once (per prompt
  version and model) and shows its label and reason with "Accept <label>",
  "Skip", and "Not right? Pick your label:" with the other labels. Accept
  confirms the suggestion; picking another label corrects it, so the
  student's label is saved and the disagreement counts. A label chosen in the
  item below still corrects the suggestion too, and the item no longer shows
  its own copy of the suggestion while Try it is on screen. With the
  suggestion focused, Enter accepts it; S skips as before. States, all in the
  same box so nothing below moves: "Asking the AI…" while it waits; "The AI
  didn't answer. Label this one yourself, or try again." as an alert with Try
  again; "Skipped: the AI's answer wasn't one of your labels. Label this one
  yourself."; and on a held-out item no suggestion is asked for, with "This
  item is kept aside to test your model later. You label these yourself; the
  AI never sees them."
- **A running count** in a polite live region, in the server's own
  agreement settings (`min_sample`, `threshold`): "The AI agreed with you on
  X of Y. Z more to check before it can label the rest." Once the check
  passes the guide moves to Do the rest.
- **The improving state.** At the server's full sample with agreement under
  its threshold, the step becomes "Make your descriptions clearer": the
  agreement in plain numbers, the items where the AI and the student
  disagreed (text, your label, the AI's label), and an editable description
  per label, with "Saving starts the check again with your new
  descriptions." Save descriptions makes a new prompt version (template
  unchanged) and returns to Try it with the check from zero; a refusal is
  shown as an alert and the edit stays. "Keep going one item at a time"
  returns to the suggestion card for this visit and never unlocks bulk
  accept: only the server's check moves the guide on.
- **Phones (640px and under), in step 4**: the panel folds to one line,
  "Step 4 of 6 · Agreed X of Y", with Details, as in step 3. The suggestion
  card sits outside the folded part, so Accept stays above the item.
- `currentAgreement`, `agreementLow` and `agreementLine` are exported, with
  the types `TryView` and `Disagreement`. Without the server's check,
  `agreementLine(null)` reads "Each answer counts toward the check."

### Changed

- The guide reads the agreement check as starting from zero as soon as a
  new prompt version (or another model) is in use, instead of showing the
  previous version's check until the first new suggestion.
- `LabellingGuide` emits `step`, `answer` (`{ suggestionId, label? }`) and
  `skip`, and takes `busy`; `AnnotationWorkspace` handles them. Steps 5 and
  6 still show today's AI panel until BAIGLE #196.

## [0.15.0] - 2026-11-25

### Added

- **The guide's step 2, "Connect AI", has its own words and controls**
  (BAIGLE #194). The shared key is offered first when the account has it,
  going straight to consent; "Use my own key instead" is beside it. Without
  usable shared access, an inline own-key form (Provider, Model, API key)
  says in one plain line what a key is and that the provider may charge.
  With an adapter that lists models, pasting the key checks it and turns the
  Model field into the provider's model list; otherwise the model is typed.
  Save key checks the key with the provider first (unless that check already
  passed for the same key, provider and address) and doesn't save a refused
  key or address; a Save asked for while the pasted key is still being
  checked waits for that check instead of being dropped. Consent says "Your
  key works." only after a passed check, and "Your key is saved." when the
  key couldn't be checked. It says the item text, label descriptions and a
  few labelled items, as examples, are sent to the named destination and
  that held-out items never are. The key field asks password managers to
  leave it alone. "Label it myself instead"
  is always there and hides the guide for the Dataset, like "Hide guide".
  States: "Checking your key…" on the button while the key is checked or
  saved; a refused key says "That key was refused by <provider>. Check it and
  paste it again."; a base URL the platform won't use says "That provider
  address can't be used: <reason>"; a failed consent says "Couldn't save
  that. Try again.", or, when the destination changed meanwhile, "The AI
  destination changed to <new>. Check it and allow again."; a shared key whose meter is down, or a
  shared allowance used up, says so as an alert with the own-key form open.
  After Allow, step 3 opens with "Connected. Before it suggests anything, show
  it 10 examples so it learns what you mean. About 5 minutes."
- **Step 3, "Show it how"** shows a count chip per label (done at 3, warning
  under 3), the total out of 10, and, on a held-out item, "This item is kept
  aside to test your model later. You label these yourself; the AI never sees
  them. It doesn't count toward the 10." The item stays in its own box below
  the panel. A label that can't reach 3 with the items left says "Only N
  items are left to label, so <label> can reach at most M. That's enough to
  continue." and no longer holds the step (`showTargets`, exported); it is
  marked skipped, not done. The count is announced in a polite live region.
- **Phones (640px and under), in step 3**: the panel folds to one line,
  "Step 3 of 6 · 6 of 10 examples", over the six-segment bar, with a
  "Details" toggle (`aria-expanded`) that opens the full step, so the item
  sits above the fold. After Allow it opens unfolded, so the hand-off line is
  seen; arriving folded, focus goes to Details rather than the hidden step
  heading.
- **`MLAdapter.listLlmModels`** (optional), and the self-hosted adapter's
  `POST /api/llm/models`, to list a provider's models and check a key. The
  provider list (`LLM_PROVIDERS`) mirrors BAIGLE's.
- `useLlmAssist` exposes `errorCode`, the refusal code behind `error`.

### Changed

- The guide's step 2 and 3 no longer show today's `LlmAssistPanel`; steps 4
  to 6 still do until BAIGLE #195 and #196.
- A shared allowance used up sends the guide back to Connect AI.

### Fixed

- Label sentences named in the guide, then left waiting because the Project
  had not allowed sending text, are now saved by today's panel once sending
  is allowed there, with the guide hidden. Before, they waited until the
  guide showed again. That save shows no "Saved as version N" notice, which
  stays for a student's own prompt edits; inside the guide, only the guide
  saves them.

## [0.14.0] - 2026-11-25

### Added

- **A guided "Label with AI help" mode in `AnnotationWorkspace`** (BAIGLE
  #193). For single-label task types (`classification`,
  `document_classification`, `judgment_prediction`) the workspace opens one
  panel titled "Label with AI help": a six-step rail (Your labels, Connect AI,
  Show it how, Try it, Do the rest, Ready to train), a hairline, then the
  current step with its rough time. The step is worked out from what the
  adapter reports each time (labels, LLM access and acknowledgement, confirmed
  labels per label, the server's agreement numbers, items left), never stored;
  `guideStep` is exported for hosts and tests. Steps 2 to 6 show today's
  `LlmAssistPanel` controls under the step title until later releases give each
  its own.
- **Step 1, "Your labels"**: two or more names, each with one sentence saying
  when to use it, with field-level errors, labels already used on an item shown
  read-only as "In use", "Saving…" while saving, and the typing kept when the
  server refuses. On a Dataset that names fewer than two labels, the labels in
  use are found by paging its labelled items (`pageAnnotationTasks`, holdout
  included; the running loop's counts without it) before the form shows.
  Saving sets the label set, then saves the sentences as the prompt's
  definitions in a new prompt version (template unchanged). Without LLM access
  yet, the sentences wait in browser storage and are saved the next time the
  prompt loads, filling only definitions that are still empty. If the
  sentences can't be saved, the guide says so with "Try again". The sentences
  also show beside the labels in the labelling sidebar.
- **"Hide guide"**, remembered per Dataset in browser storage
  (`vmlb-guide-hidden:<datasetId>`), shows today's AI panel unchanged with a
  one-line "Show guide" link. Without storage the guide shows. A Dataset that
  already has LLM suggestions, or a Model-led loop running, with nothing
  stored, opens on today's panels.
- `AnnotationWorkspace` prop `guide?: 'auto' | 'hidden' | 'shown'` (default `auto`;
  `shown` opens the guide for one visit whatever was stored):
  `hidden` opens the screen without the guide for one visit, for a host's
  "Label by hand".
- Optional `MLAdapter.setDatasetLabels(datasetId, labels)`, implemented by the
  self-hosted adapter as `PUT /datasets/<id>/label-set` with
  `{"labels": [...]}`, returning the Dataset and rejecting with the server's
  plain `error`. The demo adapter follows the same rules.
- Other task types say "AI help isn't available for this kind of task yet."
  where the host offers LLM help.
- `LlmAssistPanel` takes `embedded` (no card or title of its own) and emits
  `state` with the access and the agreement check as last read.
- `stepsMet` (exported) says which steps' own conditions are met. The rail
  marks a step done only then; steps passed because nothing was left show as
  skipped.

### Changed

- For hosts whose adapter provides `getLlmStatus`, the guide now replaces the
  standalone LLM card (`LlmAssistPanel`) by default on single-label task
  types; "Hide guide" or `guide: 'hidden'` brings the card back.
- `ActiveLearningPanel` ("Let the Model choose what to label next") is hidden
  while the guide shows, so the guide is the one next action. Hosts without
  `getLlmStatus` get no guide and keep the panel as before.

## [0.13.0] - 2026-11-23

### Fixed

- A shared key the usage meter cannot vouch for is treated as no usable
  access (#166): when the status says `shared_key_available: false`, the panel
  shows the backend's reason instead of the "Suggestions use the shared key…"
  line, hides everything that would spend the shared key, and opens the
  "Add your own API key" form straight away — saving a key still switches the
  panel to the BYOK line. Older backends that omit the field are unaffected.

## [0.12.0] - 2026-11-18

### Added

- **The wizard offers the NER and summarization models** (#14, BAIGLE #117):
  `legalbert_ner` and `distilbert_ner` for an NER Dataset, and `t5_small` for a
  summarization Dataset. Each has a catalogue entry, a plain-language guide and
  a parameter form whose keys, ranges and defaults match legal-ml-core's.
- Model scores are shown per view. The model list shows accuracy, F1, ROUGE-1
  and ROUGE-L, so classifiers now show F1 beside accuracy. The model page and
  the training monitor show accuracy, precision, recall and F1 for classifiers;
  F1, with precision and recall, for entity models; and ROUGE-1, ROUGE-2 and
  ROUGE-L for summarization models. A score is never a blank or NaN. The
  parameter explorer offers the ROUGE scores too.
- The model page shows an entity model's predictions as each entity with its
  type ("No entities found" when there are none) and its per-entity report,
  and a summarization model's prediction as the written summary; neither shows
  the classifier performance chart.
- `isEntityModelType`, `isSummaryModelType`, `ENTITY_MODEL_TYPES` and
  `SUMMARY_MODEL_TYPES` are exported.

### Fixed

- The wizard no longer lets a model the dataset cannot train be created: a
  model chosen while the fit was loading is replaced once the fit says it
  cannot train it (or leaves it out), as is one the fallback catalogue does
  not offer; Create & train waits for the fit or catalogue, and only the
  latest request counts when the dataset changes, defaults included. A
  model the dataset is not offered can never be chosen (by a click, the guide
  or a late overview) or submitted; the guide falls back from a
  recommendation that is not offered and says so; and a catalogue that names
  the task with no models offers none rather than the built-in list.

## [0.11.0] - 2026-11-17

### Added

- **A type scale a host can theme** (BAIGLE #153): `--vmlb-font-size-2xs`,
  `-xs`, `-sm`, `-md`, `-base`, `-lg`, `-xl`, `-2xl` and `-3xl`, in
  `themeTokens` as `font-size-*`. Every font size in the components now comes
  from the scale, so a host maps it onto its own the way it maps colour,
  radius and spacing.
- `--vmlb-label-case` and `--vmlb-label-tracking` (`label-case`,
  `label-tracking`) for the small labels and eyebrows (`.vmlb-label`, the
  model lens badge, the guide's recommendation label). The defaults keep them
  uppercase; `none` and `0` give sentence case.
- **The demo offers LLM suggestions** (BAIGLE #156): an Annotate view on a
  Dataset of 40 lease clauses, and LLM methods on the demo adapter that run in
  memory, with no network calls. A keyword rule stands in for the model
  (`shall not` → Prohibition, `shall`/`must` → Obligation, `may` → Permission),
  with a one-line reason. It keeps legal-ml-core's rules: consent per Dataset
  before anything is sent, at most 10 items a request, a 200,000-token monthly
  limit on the shared key, and bulk accept at 30 checked items with 80%
  agreement. Labelling many items runs as a short job. Demo code only: the
  published library is unchanged.
- Summarization, folded in from the standalone summarizer package, which is
  retired. `SummarizationWidget` composes `SummaryInputPanel`, `SummaryControls`,
  `SummaryProgress` and `SummaryDisplay`; `SummaryResultsPanel`,
  `SummaryVersionHistory`, `SegmentationEditor` and `SummaryExportPanel` read a
  host-supplied `SummaryStoreAdapter`. All are registered by the plugin, styled
  with the builder's tokens, and shown in the demo's Summarise view.
- Optional `MLAdapter` methods `summarize`, `getSummarizationJob` and
  `getSummarizationModels` for legal-ml-core's `/api/summarize` routes, implemented
  by `createSelfHostedAdapter` and the demo adapter.
- `useSummarization` polls a request until it is `complete` or `error`; a 404 or
  other 4xx ends it at once, a network error or 5xx is retried up to five times
  in a row.
- The model picker is filled from `GET /api/summarize/models`; abstractive models
  are disabled while the server reports none available.
- `buildExport`, `downloadExport` and the summarization types are exported.
- `LlmStatus.shared_key_configured`, optional: whether the platform has a shared
  key at all, for any account.

### Fixed

- **The LLM panel blamed the account when the platform had no shared key.**
  With `mode: 'none'` it said "not available for your account" whether the
  deployment had no shared key or had one this account may not use. When the
  status says `shared_key_configured: false` it now says "This platform has no
  shared LLM key. Add your own API key to use LLM suggestions." Without the
  field (older servers) the wording is unchanged. Needs legal-ml-core 0.14.1 for
  the new wording (reducing_digital_divide #155).

### Changed

- Sizes between steps snap to the scale: 15px titles (model tiles, guide
  questions) become 16px, the 17px confusion-matrix and tile titles and the
  19px wizard step titles become 18px, the 22px training stat becomes 20px,
  and the 13.6px model-fit reason becomes 13px.
- The summarization components use the scale too; the 17px results-tile title
  becomes 18px.
- The annotation kit follows the type scale (BAIGLE #154): `.vmlb-kit` maps
  the kit's `--lak-font-size-2xs` … `-base`, `--lak-label-case` and
  `--lak-label-tracking` onto the builder's tokens, so the kit's panels,
  suggestion cards and badges use the same sizes as the rest of the builder.
  The kit pin moves to `ede6317`, which reads them
  (MaastrichtU-BISS/vue-legal-annotation-kit#13).
- Errors from `createSelfHostedAdapter` carry the response's HTTP `status`.

### Removed, compared with the standalone summarizer

- The adapters that called hosted LLM APIs directly, and the separate summarization adapter type:
  summaries go through the self-hosted backend only.
- Server-sent events: progress is polled only.
- The `theme` prop and `--vsumm-*` tokens: the builder's theme applies.
- The `availableModels` prop: models come from the server.
- PDF and Word uploads, which were read as text: uploads are plain `.txt`.


## [0.10.1] - 2026-11-13

### Fixed

- **Review labels could save one item's labels onto another.** Moving to the
  next item showed it with the previous item's labels until a real server
  answered, and Back or Next then saved them onto it. The item and its labels
  now arrive together. Found in BAIGLE #149 QA.
- Two labels in a set no longer share a colour when their names hash alike
  (Civil and Criminal did): `kitLabelset` gives a later one the next free colour.

## [0.10.0] - 2026-11-13

### Added

- **Review labels** in `AnnotationWorkspace` (BAIGLE #148): the Dataset's labelled
  items in row order, filtered by label, in the kit with Back/Next. It says where
  each label came from (`labelSourceText`) and what the file said for a changed
  file label. Only a real change is saved (`assignmentChanged`), as a person's
  label. Needs the new optional adapter method `pageAnnotationTasks(projectId,
  { status, datasetId, label, includeHoldout, limit, offset })` → `{ tasks, total }`,
  which `createSelfHostedAdapter` implements against legal-ml-core 0.13.
- `AnnotationAssignment` carries `labelSource`, `fileLabel` and `hint`; an NER item
  shows the file's entity types above the text. `AnnotationTask` has `file_label`.

### Changed

- A Dataset whose rows all have labels ends on "Every item has a label" with
  Review labels, not on a dead end; the end state no longer says "You annotated",
  as file labels count. The kit's theme mapping (`.vmlb-kit`) moves to the shared
  stylesheet.

## [0.9.0] - 2026-11-13

### Changed (breaking)

- `AnnotationWorkspace` shows each item in
  [legal-annotation-kit](https://github.com/shashankmc/vue-legal-annotation-kit)'s
  `AnnotatorView` (BAIGLE ADR 0007). Two adapter methods are now **required**:
  `getAnnotationAssignment(taskId)` → `AnnotationAssignment` and
  `saveAnnotationAssignment(taskId, assignment)` → `AnnotationTask`
  (legal-ml-core `GET`/`PUT /api/annotation/tasks/<id>/assignment`). Adapters
  without them, such as Legal Blocks', must add them before upgrading.
- The kit's Save replaces **Save & Next** and the N key; Skip moves into the kit's
  header and keeps the S key. Single-label items take one tag at a time, NER spans
  may not overlap, and relations, confidence and metadata are hidden.
- A Dataset that names no labels gets a **New label** field above the labels;
  a new label is saved with the first item that uses it.
- `legal-annotation-kit` is a dependency (pinned by commit until it releases);
  its stylesheet is bundled into `vue-legal-ml-builder/style.css`, and its colours
  follow the builder theme, light and dark.
- The LLM suggestion for the item on screen is a legal-annotation-kit proposal
  (BAIGLE #140): Accept confirms it, **Change to…** corrects it, Reject rejects it,
  and the agreement check refreshes. The builder's own suggestion card is gone.
- Removed from the exports: `canSaveAnnotation`, `toggleLabel`, `nerSegments`,
  `addEntity` and the `EntitySpan` type, and `save(label)` from `useAnnotation`;
  the kit does that work now.

### Added

- `createSelfHostedAdapter` implements both methods; `AnnotationAssignment`,
  `labelColour(name)` (a label's stable colour) and `kitLabelset(names)` are exported.

### Unchanged

- The queue, progress, holdout, end states, `ActiveLearningPanel` and
  `LlmAssistPanel` (key, acknowledgement, prompt, agreement, bulk accept and jobs).
  A label saved over a waiting suggestion still confirms or corrects it.

## [0.8.0] - 2026-11-13

### Added

- Optional adapter method `getModelFit(datasetId)` → `ModelFit` (legal-ml-core
  0.11: `GET /api/models/available?dataset_id=`). With it, the model step lists
  every model: those that cannot train the chosen Dataset are greyed out, cannot
  be chosen, and say why; the guide and the default choose only among the rest.
  When none fits, a note says so with the server's advice.
- `createSelfHostedAdapter` implements `getModelFit`; `ModelFit` is exported.

## [0.7.0] - 2026-11-06

### Added

- LLM suggestions in `AnnotationWorkspace`, for single-label classification, through a
  new `LlmAssistPanel` (legal-ml-core 0.7.0 `/api/llm`). It appears only when the adapter
  implements `getLlmStatus` and the Dataset names two labels, so Legal Blocks adapters
  are unchanged. The panel:
  - says whether the shared key, the user's own key or none is in use, where text is
    sent, and the shared key's tokens left this month;
  - adds and deletes an own key (base URL, model, key). The key is write-only: it is
    cleared from the form once sent and never shown again;
  - asks each Project to acknowledge the destination the backend names before anything
    is sent, and again when it changes;
  - suggests labels for the current batch. Each suggestion shows on its item with the
    rationale, with Accept and Reject; choosing another label corrects it. None is a
    label until confirmed;
  - shows the agreement check (items checked out of the host's minimum, agreement
    against its threshold) and keeps bulk accept locked until it passes;
  - edits the prompt under "Advanced": label definitions and the template, saved as a
    new version, with the backend's reason when an edit is refused;
  - labels the next items in the queue, or every pending item, as a job on the worker,
    after a cost estimate, and follows its progress;
  - at the monthly limit, says so and offers an own key.
- An LLM-suggested first batch in `ActiveLearningPanel` (legal-ml-core 0.8.0), offered
  when the server's `seed_sources.llm` is true and the adapter implements the new
  `estimateActiveLearningSeed`. Start first shows what the LLM labels, the tokens and
  the destination, and starts only on "Start with the LLM"; over the monthly limit it
  offers an own key instead. If the Project has not allowed the destination, it asks,
  then starts. While the LLM chooses the batch the panel shows its progress, and the
  workspace serves the batch once it is ready; if the LLM fails, the random order
  stays.
- The suggestion batch follows the server's `max_sync_tasks` when the status reports it.
- Optional `MLAdapter` methods for every `/api/llm` route (`getLlmStatus`, `saveLlmKey`,
  `deleteLlmKey`, `acknowledgeLlmDestination`, `getLlmPrompt`, `updateLlmPrompt`,
  `createLlmSuggestions`, `listLlmSuggestions`, `confirmLlmSuggestion`,
  `rejectLlmSuggestion`, `getLlmAgreement`, `bulkAcceptLlmSuggestions`,
  `estimateLlmAnnotation`, `startLlmAnnotation`, `getLlmJob`), implemented by
  `createSelfHostedAdapter`. Its refusals keep the backend's `code` and `destination`
  (`LlmRefusalError`). The `Llm*` types, `LlmAssistPanel` and `useLlmAssist` are exported.
- `useAnnotation` has `confirmSuggestion`, which accepts or corrects a suggestion for the
  item on screen and moves on.

## [0.6.0] - 2026-11-05

### Added

- `TrainingCurves` draws a classical run's learning curve (legal-ml-core
  `monitoring.learning_curve`) on a chart of its own, "Learning curve", against the
  number of training examples. Its `learning_curve_*` points are left out of the
  Training and Evaluation charts, and stay apart when `groupBy` is `'none'`. A slot's
  `charts` has it with `group: 'learning_curve'`, and `isLearningCurvePoint` is exported.
  `ModelTypeInfo.supports_learning_curve` says whether a model type can record one.

- `MonitoringSettings` and `ModelParameters` are exported: a run's own monitoring goes
  under `parameters.monitoring` (`log_every_n_steps`, `eval_strategy` with `eval_steps`,
  `include` / `exclude` name globs, `flush_every_points` / `flush_every_seconds` for how
  often metric points are written, and `learning_curve` / `system_metrics`). `MlModel.parameters`, `createModel` and `updateModel` use
  `ModelParameters`. A refusal of one of these names `monitoring.<setting>` as its field.
- `npm test` also type-checks the type-level tests (`tests/*.test-d.ts`), through
  `npm run test:types`.
- The training curves can be configured. `TrainingCurves` takes `metrics` (which metrics to
  draw), `groupBy` (`'group'`, or `'none'` for one chart), `xAxis` (`'step'` or `'epoch'`),
  `pollIntervalMs`, `smoothing` (a moving-average weight from 0) and `logScale`, and
  `TrainingMonitor` passes them through. Unset, the curves look and poll as before.
- App-wide defaults for those settings, through the plugin's `trainingCurves` option or
  `provide('vmlb:trainingCurves', …)`. A prop overrides its default. `TrainingCurvesOptions` is
  exported.
- The resource readings a run takes with `monitoring.system_metrics` on are drawn one
  chart per unit, each titled with it: Memory (MB), GPU use (%), Speed (samples/s)
  and Time remaining (s). Its value axis names the unit. `CurveChart` has the
  `unit`. It is the point's `unit` from legal-ml-core; a point without one gets it
  from the end of its name through `metricUnitOf(name)`.
  A host matching the single System chart's title must update.
- A default slot on `TrainingCurves` lets a host draw the curves its own way. It gets the
  configured `charts`, the `stages` and the raw `points`. `curveCharts` takes the same
  settings as a second argument (`CurveChartOptions`), and a chart with grouping off has the
  group `all`.
- `TrainingMetricPoint` has `group` (`TrainingMetricGroup`: `train`, `eval`, `system` or
  `stage`) and, for fine-tuning, `training_step`, the trainer's own step. `step` stays the
  polling cursor. A point without a group gets one from its name, as legal-ml-core does.
  It also has `x_kind` (`TrainingXKind`: `step`, `iteration` or `training_examples`), what
  its `training_step` counts, and `unit`, a system point's unit. A chart's x-axis title
  follows `x_kind`, so logistic regression's loss by iteration is drawn against
  Iteration, not Training step. A point without `x_kind` gets it from its name through
  `xKindOf`, which is exported.
  `TRAINING_METRIC_GROUPS`, `metricGroupOf`, `curveCharts` and `stageEvents` are exported
  for hosts that draw their own curves.
- `TrainingMonitor` has a Stop training button while a run is in progress. It asks inline
  before stopping, so hosts need no dialog of their own. A stopped run then reads Training
  stopped, with Train again, instead of Training failed, and the component emits `stopped`.
  When the run ends before the stop arrives, it says so.
- `useTraining().stop()` resolves to `'stopped'`, `'finished'` (the run ended first) or
  `'error'` (still running; `error` says why and polling continues), and `isStopping` is
  true while it is in flight.
- `ModelParameterForm`, the settings form from `ModelCreateWizard`, can be used on its own,
  for example to change a trained Model's settings. Give it `modelType`, the starting
  `parameters` (missing ones take their defaults), and optionally `modelInfo`, `rowCount`,
  `labels`, `refusedField` and `refusalId`. It reports the settings to send in a `change`
  event. The wizard looks and behaves as before.
- `MLAdapter.updateModel(id, { name?, parameters? })`, optional, renames a Model or replaces
  its settings. `createSelfHostedAdapter` sends it as `PUT /models/<id>`, and a refusal keeps
  its `field` as with `createModel`.
- The guide settles settings as well as the Model, and says why in one or two plain sentences. A `GuideOption` can
  carry `settings: { parameters, why }`. Its answers on rules a colleague can follow, getting the most results right,
  and setting unusual documents aside now come with a shorter tree, more trees and comparing documents by their words.
- The guide fits its advice to the Dataset. When the most common label is at least three times the rarest, it weights
  rare labels up wherever the Model can. Below 1,000 documents it recommends a Model other than LegalBERT or RoBERTa.
  `adviseFor(option, facts?, context?)` gives this advice to a host. Its settings go through the same schema and rules
  as the settings form, using the backend's catalogue when given, so the backend does not refuse them.
- `ModelQuestionTree` takes optional `rowCount`, `labelCounts`, `catalogue` and `availableModels`, and
  `ModelCreateWizard` passes them. The wizard now reads the Dataset's overview even when the Dataset declares its labels.

### Changed

- `TrainingCurves` draws one chart per group (Training, Evaluation, System), each against
  the training step, falling back to the epoch. Stage markers are listed as labelled events
  instead of lines at 1.0. The single `#vmlb-training-curves` chart is now one
  `.vmlb-curves-chart` per group, with plot ids `vmlb-training-curves-<group>`.
- The demo adapter's training run has a loss curve and two evaluations as well as its stages.
- `ModelCreateWizard` opens the model step on the guide questions instead of folding them away. "Choose a model myself"
  swaps them for the full grid, and "Help me choose instead" brings them back. The default model is still chosen, so
  skipping the questions changes nothing. The `details.vmlb-chooser` disclosure and its "Help me choose a model"
  summary are gone, and `.vmlb-show-models` now reads "Choose a model myself".
- The guide's questions and answers are in plain words, and its recommendation gives the reason for the answer
  instead of the model's technical description. Hosts or tests that match the old wording must update it.
- `ModelQuestionTree`'s `select` event is `select(modelType, parameters)`, and now sends the recommended settings
  with the Model. With `autoApply` it sends them again if the Dataset's facts arrive later and change the advice.

### Removed

- Named entity recognition and text summarisation offer no models, and `decisionTreeFor` and `quickGuideFor`
  return `null` for them, because the backend cannot train them yet. The wizard says so instead of offering
  LegalBERT and RoBERTa. It reads "A Model cannot be trained for … yet. Choose a Dataset with another task type."

### Fixed

- A component mounted with `mountComponent` now follows the props passed later through
  `updateProps`. Before, it kept the props it was mounted with.
- Without the backend's catalogue, the settings form and the guide keep to legal-ml-core's limits: Maximum Tree
  Depth stops at 50, Regularisation (C) at 100, and Number of Clusters at the Dataset's rows, with the other
  numbers' maxima to match. Before, they could offer values the backend refuses. `ParameterFieldSchema` gains
  `atMostRows`.

## [0.5.5] - 2026-10-31

### Added

- A refusal that names a setting offers a "Go to" button, so that setting can be reached on a phone.

## [0.5.4] - 2026-10-31

### Added

- `createSelfHostedAdapter` keeps a refusal's `field` on the Error it throws, typed as
  `RefusalError`. Adapters that send none work as before.
- When a refusal names a setting, `ModelCreateWizard` marks it with `aria-invalid` and
  `aria-describedby` pointing at the alert, and opens Advanced settings. The mark clears
  on any change. The alert stays beside the buttons, and the buttons stay in view.

## [0.5.3] - 2026-10-31

### Fixed

- A refusal keeps Create & train in view when the alert pushes the buttons past the viewport.

## [0.5.2] - 2026-10-31

### Fixed

- `ModelCreateWizard` shows a refusal beside Create & train, as an alert, instead of out
  of view at the top of the form, and clears it when a value changes.

## [0.5.1] - 2026-10-31

### Changed

- `ModelCreateWizard` takes options, ranges and defaults from the backend catalogue,
  and adds only the explanations, so the two cannot drift. `parameterSchemas` remains
  the fallback for a host without one, and is aligned with legal-ml-core.
- The wizard applies the catalogue's new `rules`: a penalty narrows the solvers, ward
  linkage narrows the distances and `liblinear` goes on a Dataset of more than two
  labels. A choice ruled out moves to one still open, and a note says why.
- New settings in the wizard: balancing labels, and the elasticnet mix, shown only
  with that penalty. NMF's L1 ratio is gone. Clearing a number uses its default.
- A cluster count is capped at the Dataset's rows, given `at_most_rows` from the
  backend. New exports: `parameterRules` and the `ParameterRule` type.
- UK spelling in parameter help, such as "penalises" and "Initialisation".

## [0.5.0] - 2026-10-30

### Changed

- `ModelCreateWizard` is shorter: the chooser questions start closed under "Help
  me choose a model", and only the chosen model shows until "Show all N models".
- Task types read in words in the wizard and `DatasetManager`, and `taskTypeLabel`
  says "text classification". User-facing copy follows UK spelling, such as "Topic
  Modelling" and "Analyse".

## [0.4.0] - 2026-10-30

### Added

- `AnnotationWorkspace` reaches parity with BAIGLE's annotation screen: choose a
  label then Save & Next, multi-label, NER span tagging, guidelines, S and N keys,
  skipped-item review, and honest end states. New props: `taskType`, `projectName`,
  `guidelines`, `rowCount`, `unlabelledRows`, `backHref`, `createModelHref`.
- `ActiveLearningPanel`: start a loop, the retrain prompt, held-back items and
  "Not independently verified". Strategies are named in plain language under
  Advanced. The LLM seed is shown disabled until LLM assistance lands.
- The panel warns by name when training opens with labels short of their minimum,
  through `trainingWarning`, and counts held-back items by label through
  `holdoutClassText`.
- A label typed wrong can be corrected from the panel, through the optional
  `correctActiveLearningLabel` adapter method.
- Optional adapter methods for active learning and `listAnnotationTasks`. Without
  them the workspace is plain annotation.
- `annotationState`, `labelledRows`, `retrainPrompt` and related helpers exported.

### Changed

- Clicking a label selects it. Saving takes Save & Next, so it no longer saves on
  click.
- Needs `legal-ml-core` with `/api/active-learning` for the loop.

## [0.3.1] - 2026-10-30

### Added

- Wizard preselects a model (Logistic Regression for classification, otherwise
  the catalogue default) and tucks settings under a closed Advanced section.
- `firstStep` prop so a host can continue its own step numbering.

### Changed

- Label names load for any selected dataset, not only a preselected one.

### Fixed

- A preselected dataset now loads the backend catalogue.
- Removed the left stripe from the model chooser tile.

## [0.3.0] - 2026-10-29

### Added

- `hideAnnotation` option (prop on `AnnotationWorkspace` and plugin option,
  default `false`): hidden views render nothing and call no annotation
  operation (#33).
- Publish workflow: on a `v*` tag, checks that the tag equals the
  `package.json` version, runs tests, the bundle-size check and the library
  build, verifies the files named by `main`, `module`, `types` and the style
  export are in the packed tarball, and publishes to the public npm registry
  (#33).
- Two-tier design token system, theme preset registry and theming API,
  `ThemeSwitcher` component, shared component primitives stylesheet, and an
  inline SVG icon component.
- Model wizard: auto-applies the recommendation, uses the backend task-type
  catalogue, and creates and trains in one action.
- FAIR4RS metadata: `LICENSE` (MIT), `CITATION.cff`, `codemeta.json` and
  `.zenodo.json`, plus a "How to cite" section in the README.
- `CHANGELOG.md` and `CONTRIBUTING.md`.

### Changed

- Redesigned `DatasetManager`, `ModelList`, `ModelCreateWizard`,
  `ModelQuestionTree`, model detail, training monitor, curves and explorer,
  `DatasetEda` and `AnnotationWorkspace`, and the demo shell (theme picker).
- README documents theming, the `plotly.js-basic-dist` host requirement,
  hiding annotation and releasing.
- `package.json`: homepage, repository and bugs point at
  `shashankmc/vue-legal-ml-builder`; adds author and keywords; the package
  now ships `LICENSE`, `CHANGELOG.md` and `CITATION.cff`.

### Fixed

- Mount through the library's own Vue runtime.

## [0.2.0] - 2026-09-22

### Added

- `ModelLens` and `ModelQuestionTree` components with lens design tokens and
  model lens/guide data, wired into `ModelCreateWizard` and exported.
- Shared self-scheduling, visibility-aware poll loop, adopted by
  `useTraining`, `useTrainingCurves` and `useModels`.
- Bundle-size gate (`npm run check:size`) for the Plotly dependency.
- CI workflow on push and pull request; `package-lock.json` is tracked so CI
  can use `npm ci`.
- Tests for the lens components, `PlotlyChart` lifecycle, `useTrainingCurves`
  and `useModels` polling.

### Changed

- Replaced `plotly.js-dist` with `plotly.js-basic-dist`.
- `PlotlyChart` diffs updates with `Plotly.react` and caches parsed plot data;
  `useTrainingCurves` appends points in place and groups metrics
  incrementally.

### Removed

- Unused `lucide-vue-next` dependency.

### Fixed

- `TrainingCurves` shows an error state instead of throwing when no adapter is
  available.

## [0.1.0] - 2026-08-28

### Added

- Initial Vue 3 component library for the legal-ML workbench (datasets, model
  configuration, training, prediction, visualization, annotation, experiment
  monitoring), extracted from the `reducing_digital_divide` SvelteKit frontend
  and driven through a host-supplied `MLAdapter`.

[Unreleased]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.18.0...HEAD
[0.18.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.5...v0.6.0
[0.5.5]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.4...v0.5.5
[0.5.4]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/shashankmc/vue-legal-ml-builder/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/68959e2...v0.3.0
[0.2.0]: https://github.com/shashankmc/vue-legal-ml-builder/compare/c9c724b...68959e2
[0.1.0]: https://github.com/shashankmc/vue-legal-ml-builder/commits/c9c724b

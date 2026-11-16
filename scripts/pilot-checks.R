# Pilot checks: dropout, comprehension / data quality, timing and pay, Prolific reconciliation.
#
# Run from the repository root after exporting the survey (and, optionally, downloading Prolific's CSV):
#   node qualtrics/export-data.js --id yin2024-label-pilot-b
#   Rscript scripts/pilot-checks.R
#
# Reads   data/raw/<id>/responses.csv, data/raw/<id>/identifiers.csv   (from qualtrics/export-data.js)
#         data/private/prolific-pilot.csv                               Prolific "Export" of the study (optional)
# Writes  nothing. It only prints tables, so nothing identifying leaves your machine.
#
# Pilot data are NOT part of the confirmatory analysis. These numbers decide the setup of the real run (minutes,
# pay, how many to recruit, whether an instruction or the wait before the reply needs changing); each decision that
# changes the report's Methods goes in the "Methods changes" table of the review note.

suppressPackageStartupMessages(library(tidyverse))

# ---- settings ---------------------------------------------------------------------------------
experiment_id <- Sys.getenv("PILOT_ID", "yin2024-label-pilot-b")   # = --id given to qualtrics/export-data.js
prolific_csv  <- "data/private/prolific-pilot.csv"
reward        <- 1.40     # USD actually paid per submission (before Prolific's platform fee)
target_n      <- 146      # planned ANALYSED participants (report, Planned sample)
min_words     <- 30
floor_rate    <- 8        # Prolific's minimum USD per hour; they recommend 12
# ------------------------------------------------------------------------------------------------

dir <- file.path("data", "raw", experiment_id)
stopifnot(file.exists(file.path(dir, "responses.csv")))
d <- read_csv(file.path(dir, "responses.csv"), show_col_types = FALSE)
ids <- if (file.exists(file.path(dir, "identifiers.csv"))) read_csv(file.path(dir, "identifiers.csv"), show_col_types = FALSE) else NULL

need <- c("Finished", "consent", "label", "desc_words", "desc_keystrokes", "desc_paste_attempts", "desc_typing_ms", "wait_ms",
          "reply_n_words", "tech_issues", "suspicion", "instructions_clear", "age", "Duration (in seconds)",
          "heard_understood", "heard_validated", "heard_affirmed", "heard_seen", "heard_accepted", "heard_cared_for",
          "emotion_happiness", "lonely_now", "mind_conveying", "familiar_copilot",
          "t_describe_Page Submit", "t_chat_Page Submit", "t_ratings_Page Submit")
for (col in need) if (!col %in% names(d)) d[[col]] <- NA
d <- d |> mutate(finished = coalesce(as.numeric(Finished) == 1, FALSE) & coalesce(as.numeric(consent) == 1, FALSE),   # people who declined consent are screen-outs, not finishers
                  minutes = as.numeric(`Duration (in seconds)`) / 60)
heard_cols <- grep("^heard_", names(d), value = TRUE)
say <- function(x) cat("\n==== ", x, " ====\n", sep = "")
cat(sprintf("%d responses in %s (Qualtrics preview and test responses were already dropped by the export).\n", nrow(d), experiment_id))

# =================================================================================================
# 1. DROPOUT
# =================================================================================================
say("1a. Funnel: how many reached each step")
reached <- list(
  "Started (any response)"             = rep(TRUE, nrow(d)),
  "Consented"                          = coalesce(as.numeric(d$consent) == 1, FALSE),
  "Wrote a description (>= min words)" = coalesce(as.numeric(d$desc_words) >= min_words, FALSE),
  "Rated emotions, got a label"        = !is.na(d$label) & !is.na(d$emotion_happiness),
  "Saw the reply"                      = !is.na(d$reply_n_words),
  "Answered the feeling-heard items"   = rowSums(!is.na(d[heard_cols])) > 0,
  "Answered the later questionnaires"  = !is.na(d$mind_conveying) | !is.na(d$familiar_copilot),
  "Finished (debrief reached)"         = d$finished)
funnel <- tibble(Step = names(reached), n = map_int(reached, sum))
funnel$`% of previous` <- c(NA, round(100 * funnel$n[-1] / pmax(funnel$n[-nrow(funnel)], 1), 0))
print(funnel)

say("1b. Where did people stop? (last step reached by those who did not finish)")
last_ix <- map_int(seq_len(nrow(d)), function(i) max(c(1, which(map_lgl(reached, ~ .x[i])))))
tibble(last_step = names(reached)[last_ix[!d$finished]]) |> count(last_step, name = "n_stopped") |> arrange(desc(n_stopped)) |> print(n = 20)
cat("A cluster at one step is a design problem: at the description the task is too demanding; at or just before the reply the wait may be too long or the chat may have failed.\n")

say("1c. Differential attrition by label (labels are assigned after the description, so earlier dropouts have none)")
lab <- d |> filter(!is.na(label))
a <- lab |> group_by(label) |> summarise(assigned = n(), n_finished = sum(finished), pct_finished = round(100 * mean(finished), 0))
print(a)
if (n_distinct(lab$label) == 2 && n_distinct(lab$finished) == 2) print(fisher.test(table(lab$label, lab$finished))) else message("Fisher test skipped: needs both labels and both outcomes.")
if (nrow(a) == 2) cat(sprintf("\nThe two labels were assigned %d and %d times (Qualtrics' even presentation is approximate, not exact).\n", a$assigned[1], a$assigned[2]))

# =================================================================================================
# 2. COMPREHENSION AND DATA QUALITY
#    There is no comprehension quiz. These are the signals the survey does record.
# =================================================================================================
say("2a. Descriptions: length and effort (the text itself is never printed)")
eff <- d |> filter(!is.na(desc_words)) |>
  transmute(words = as.numeric(desc_words), keys_per_word = as.numeric(desc_keystrokes) / words, paste_attempts = as.numeric(desc_paste_attempts),
            typing_s = as.numeric(desc_typing_ms) / 1000)
print(summary(eff))
cat(sprintf("\nWithin 5 words of the %d-word floor: %d of %d.  Fewer than 2 keystrokes per word (dictation or autofill?): %d.  Paste attempts > 0: %d.\n",
            min_words, sum(eff$words < min_words + 5), nrow(eff), sum(eff$keys_per_word < 2, na.rm = TRUE), sum(eff$paste_attempts > 0, na.rm = TRUE)))

say("2b. Did the chat work? Reply length (target 57 words) and how long the reply took to appear")
d |> filter(!is.na(reply_n_words)) |> group_by(label) |>
  summarise(n = n(), mean_words = round(mean(as.numeric(reply_n_words)), 1), min = min(as.numeric(reply_n_words)), max = max(as.numeric(reply_n_words)),
            off_target_25pct = sum(abs(as.numeric(reply_n_words) - 57) / 57 > .25), median_wait_s = round(median(as.numeric(wait_ms), na.rm = TRUE) / 1000, 1)) |> print()
cat(sprintf("Reported technical issues with the chat: %d of %d who answered.\n", sum(as.numeric(d$tech_issues) == 2, na.rm = TRUE), sum(!is.na(d$tech_issues))))
cat("The reply is generated live and stored once. Read a few in data/private/qualtrics-<id>-text.csv (reply_text) and check that they could plausibly be written by a person, in BOTH labels: the human label only works if they do.\n")

say("2c. Did they read the reply? Seconds on the ratings page and on the chat page")
print(summary(as.numeric(d$`t_ratings_Page Submit`)))
print(summary(as.numeric(d$`t_chat_Page Submit`)))
cat(sprintf("Under 10 s on the ratings page (reply plus 13 statements): %d of %d.\n", sum(as.numeric(d$`t_ratings_Page Submit`) < 10, na.rm = TRUE), sum(!is.na(d$`t_ratings_Page Submit`))))

say("2d. Straight-lining on the six feeling-heard items")
h <- d[heard_cols]; n_ans <- rowSums(!is.na(h)); same <- n_ans == 6 & apply(h, 1, function(x) length(unique(x[!is.na(x)])) == 1)
cat(sprintf("All six answered: %d of %d with any; identical answers on all six: %d.\n", sum(n_ans == 6), sum(n_ans > 0), sum(same)))

say("2e. Manipulation check (suspicion, 1-7) by label")
d |> filter(!is.na(suspicion)) |> group_by(label) |> summarise(n = n(), mean = round(mean(as.numeric(suspicion)), 2), pct_5plus = round(100 * mean(as.numeric(suspicion) >= 5), 0)) |> print()
cat("The AI-label item asks about suspecting a HUMAN; the human-label item asks about suspecting an AI. High values in the human-label group mean the 'another participant' story is not believed, which weakens the manipulation.\n")

say("2f. Instruction clarity (1-5)")
ic <- as.numeric(d$instructions_clear); ic <- ic[!is.na(ic)]
if (length(ic)) cat(sprintf("n = %d, mean = %.2f, share rating 1-2 = %.0f%%. Read the free-text comments in the private text file.\n", length(ic), mean(ic), 100 * mean(ic <= 2))) else cat("No answers yet.\n")

# =================================================================================================
# 3. TIMING AND PAY
# =================================================================================================
say("3a. Minutes from start to finish (finishers)")
fin <- d |> filter(finished)
if (nrow(fin)) {
  q <- quantile(fin$minutes, c(.1, .25, .5, .75, .9), na.rm = TRUE)
  print(tibble(n = nrow(fin), mean = round(mean(fin$minutes), 1), p10 = round(q[1], 1), p25 = round(q[2], 1), median = round(q[3], 1), p75 = round(q[4], 1), p90 = round(q[5], 1), max = round(max(fin$minutes), 1)))
  cat("A very long maximum means someone left the tab open; use the median and the 75th percentile, not the mean. The wait before the reply (20 to 25 s) is part of these minutes.\n")
  fin |> summarise(describe_s = median(as.numeric(`t_describe_Page Submit`), na.rm = TRUE), chat_s = median(as.numeric(`t_chat_Page Submit`), na.rm = TRUE),
                   ratings_s = median(as.numeric(`t_ratings_Page Submit`), na.rm = TRUE)) |> mutate(across(everything(), ~ round(.x, 1))) |> print()

  say("3b. Pay: what the observed median means per hour")
  med <- median(fin$minutes, na.rm = TRUE)
  print(tibble(reward = reward, median_minutes = round(med, 1), hourly_at_median = round(reward / (med / 60), 2), meets_floor = reward / (med / 60) >= floor_rate,
               reward_for_12_per_hour = round(12 * med / 60, 2), minutes_to_enter_on_Prolific = ceiling(med)))
  cat(sprintf("Prolific judges the hourly rate on ACTUAL average time and wants a whole number of minutes for the estimate. Floor $%d/h, recommended $12/h.\n", floor_rate))
} else cat("No finished responses yet.\n")

# =================================================================================================
# 4. PROLIFIC RECONCILIATION (optional): did every paid submission leave data, and vice versa?
# =================================================================================================
say("4. Prolific vs. our data")
clean <- function(x) tolower(gsub("[^A-Za-z0-9]+", "_", trimws(x)))
if (file.exists(prolific_csv) && !is.null(ids)) {
  pr <- read_csv(prolific_csv, show_col_types = FALSE); names(pr) <- clean(names(pr))
  cat("Prolific status counts:\n"); print(count(pr, status))
  ours <- d |> select(participant_id, finished) |> left_join(select(ids, participant_id, PROLIFIC_PID), by = "participant_id") |>
    filter(!is.na(PROLIFIC_PID)) |> group_by(PROLIFIC_PID) |> summarise(finished = any(finished), n_records = n(), .groups = "drop")
  m <- full_join(pr |> select(PROLIFIC_PID = participant_id, status, time_taken), ours, by = "PROLIFIC_PID")
  cat("\nPaid or awaiting review but NO finished record in our data (look for a partial response in Qualtrics):\n")
  print(m |> filter(status %in% c("APPROVED", "AWAITING REVIEW"), !coalesce(finished, FALSE)) |> select(PROLIFIC_PID, status, n_records))
  cat("\nFinished here but no submission on Prolific (opened the link without Prolific, or a test run with a real ID?):\n")
  print(m |> filter(is.na(status), coalesce(finished, FALSE)) |> select(PROLIFIC_PID, n_records))
  cat("\nSeveral records for one Prolific ID (Qualtrics' ballot-box prevention should stop repeats; keep the first finished one):\n")
  print(m |> filter(n_records > 1) |> select(PROLIFIC_PID, n_records))
  cat("\nProlific's own 'time taken' (minutes), approved submissions:\n")
  print(summary(as.numeric(pr$time_taken[pr$status %in% c("APPROVED", "AWAITING REVIEW")]) / 60))
} else message("No Prolific CSV (", prolific_csv, ") or identifiers.csv: skipped.")

# =================================================================================================
# 5. HOW MANY TO RECRUIT
# =================================================================================================
say("5. Recruiting target from the pilot rates")
fr <- mean(d$finished)
cat(sprintf("Pilot: %.0f%% of everyone who started finished.\n", 100 * fr))
for (r in unique(round(c(fr, 0.75, 0.85, 0.90), 2))) if (is.finite(r) && r > 0)
  cat(sprintf("  if %.0f%% of starters finish and ~3%% are excluded afterwards: recruit %d to get %d analysed\n", 100 * r, ceiling(target_n / (r * .97)), target_n))
cat("One session means no between-session attrition, but the typed description and the wait add their own dropout. Use the observed rate if the pilot has at least 20 people; otherwise be conservative.\n")

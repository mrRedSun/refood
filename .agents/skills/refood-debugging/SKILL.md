---
name: refood-debugging
description: Diagnosis loop for bugs in refood. Use when something is broken, flaky, wrong or slow, before changing any code to fix it.
---

# Debugging refood

## 1. Go red

Build one command that fails because of this bug, and run it before forming a theory. It shows the reported symptom itself, gives the same verdict each time, and takes seconds.

Try in this order: a test at the seam that reaches the bug; the api's [end-to-end suite](../../../docs/testing.md#the-api-end-to-end) with its scripted model; the web app's [demo](../../../docs/testing.md#the-readme-demo) in a browser; a throwaway script around one service; `git bisect run` when it once worked.

- **Flaky:** raise the rate until it can be worked with. Repeat it, run it in parallel, narrow the timing, take the clock from `TestClock`.
- **Slow:** measure a baseline first, with a timer or `EXPLAIN ANALYZE`, and compare against it.
- **The chef's answer is wrong:** check what it was given and what its tools returned with a scripted model. What only the live chef shows is `PVE`'s to run.
- **No way to reproduce it:** say on the issue what you tried and what you need, such as the steps, the device or a log line.

Then cut inputs and steps one at a time until everything left is needed for the failure.

## 2. Find the cause

Write three to five possible causes, likeliest first, each with what it predicts: "if it is X, then changing Y makes it go away". Test one at a time, changing one thing. Give every temporary log one prefix, such as `[DEBUG-a4f2]`, so that one search finds them all.

Replace each secret with `<REDACTED>`, and leave out Members' data, in anything you show or post.

## 3. Fix it

- Turn the smallest failing case into a regression test, see it fail for the reported reason, then fix the cause and see it pass. When no seam reaches the real pattern, say so in the pull request; that is a finding about the design.
- Look for the same cause elsewhere, and fix it there too.
- Ask what the bug already wrote. Saved data that is wrong is put right, or the pull request says why it stays.

## A test that fails by chance

A test that passes and fails on the same code is fixed at once or removed completely ([Testing](../../../docs/testing.md#tests-that-fail-by-chance)). Report it on your issue; PVE makes it somebody's next task, ahead of features. Show first that the test is at fault and not the app, by making it fail on purpose, and then that the fix holds over many repeats. Never skip it, retry it or sleep longer. When it can't be made reliable quickly, delete it, and the pull request says what is no longer covered.

## Done

- The command of step 1 passes on the full original case.
- No temporary log or script is left.
- The pull request names the cause.

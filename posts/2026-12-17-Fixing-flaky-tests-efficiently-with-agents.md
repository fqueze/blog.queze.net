---
title: "Fixing flaky tests efficiently with agents"
date: 2026-12-17T12:52:00
category: Mozilla
tags: [testing, debugging]
---
Ask an AI agent to fix an intermittent test failure, and it will produce a patch, usually a good looking one. Whether that patch fixes the failure we actually see in CI is another question, and answering it shouldn't cost engineers their time.

## Fixing the failure seen in CI

When pointed at a log that doesn't say what happened, agents often produce fixes for issues they made up. When they find a real race by reading the code, it may not be the one failing in CI: the fix gets reviewed and landed, the failure still occurs, and we have to work on it again.

Introducing delays to make the test fail more often, with chaos mode or by [simulating a slow CI machine](/post/2026/12/07/Reproducing-CI-only-failures-on-a-fast-workstation.html), has the same problem: it produces a failure we can reproduce, not necessarily the one that's painful in CI.

Some of our test harnesses [run with the profiler enabled](/post/2026/11/25/Debugging-an-intermittent-failure-that-never-reproduced-locally.html), so a failing test comes with detailed information about what happened. We can thus know what happens even for failures we don't know how to reproduce yet, even for one that happens once a week. My workflow uses the profile not to decide which fix to write, but to find which behavior actually triggered the failure, typically a race, so that the agent knows what needs to be reproduced.

To work quickly on a fix, and be confident it works, we first need a way to reproduce the failure locally. So the agent widens the race the profile shows, with a delay or a forced flush, until the test fails locally the way it failed in CI.

In the rare cases where the profile doesn't show enough to know where to widen, the agent writes DEBUG patches that add specific debug logging or profiler markers, and that I can push to try. Some of these markers are more generally useful and worth landing, so that the next similar investigation can happen in a single step.

A fix that works locally can still fail on other platforms, or break another test. So every fix goes to try, with the jobs where the failure happened repeated, and [test-verify](/post/2026/11/28/Every-mochitest-can-now-run-alone-and-twice-in-a-row.html) for the changed tests. A failure is sent back to the agent whose patch caused it, and the work resumes until the fix is reliable.

To enforce that none of these steps is skipped, the agent must write down detailed evidence: what it found, how it reproduced the failure, and how often the test failed without and with the fix. Having to write them keeps the agent from presenting a fix that no data supports. These notes also give observability into the process, to debug it when it fails, or to optimize it. In most cases, no human reads them.

## Saving engineers' time

Engineers are busy, and tired of AI slop: a patch that wastes their time once costs their trust in the next ones.

I don't look at a patch before it's green on try, with all the evidence available: links to the profile, an explanation of the reproduction, and the try and local results. No patch goes to Phabricator before I have reviewed and approved it locally, and with that data, my review doesn't turn into an investigation.

Reviewers shouldn't have to redo that work either. The test plan gives them, in as few words as possible, all they need to trust that the work to ensure the fix works has been done: a few bullet items with links, summarizing the detailed evidence without adding anything to it. Their work is then reduced to deciding whether the fix looks acceptable, or whether they would prefer another approach. They don't have to read the test plan: it's there for when they want to know more. Here's the test plan of [the fix](https://phabricator.services.mozilla.com/D349644) for [bug 2079557](https://bugzilla.mozilla.org/show_bug.cgi?id=2079557 "Bug 2079557 - High frequency browser/base/content/test/browser-general/browser_bug585785.js | single tracking bug"):

> - Times out on Windows 11 standalone browser-chrome in CI, 58–80% of runs: [browser_bug585785.js](https://tests.firefox.dev/test.html?test=browser%2Fbase%2Fcontent%2Ftest%2Fbrowser-general%2Fbrowser_bug585785.js).
> - Profile of a failing debug run: [the style flush in addTab](https://profiler.firefox.com/from-url/https%3A%2F%2Ffirefox-ci-tc.services.mozilla.com%2Fapi%2Fqueue%2Fv1%2Ftask%2FEoTvRJBgRLyqKn5m3D3WFg%2Fartifacts%2Fpublic%2Ftest_info%2Fprofile_browser_bug585785.js.json.gz/marker-chart/?globalTrackOrder=cwe0ab761549382&hiddenGlobalTracks=1w8&hiddenLocalTracksByPid=8508-02w47wb~9008-01~3492-01~10108-01~7076-01~9228-01~10208-01~9944-01~7516-01~9788-0w24w6~7860-1~8100-1&thread=0&v=17&marker=51839), then [the mouse event's layout](https://profiler.firefox.com/from-url/https%3A%2F%2Ffirefox-ci-tc.services.mozilla.com%2Fapi%2Fqueue%2Fv1%2Ftask%2FEoTvRJBgRLyqKn5m3D3WFg%2Fartifacts%2Fpublic%2Ftest_info%2Fprofile_browser_bug585785.js.json.gz/marker-chart/?globalTrackOrder=cwe0ab761549382&hiddenGlobalTracks=1w8&hiddenLocalTracksByPid=8508-02w47wb~9008-01~3492-01~10108-01~7076-01~9228-01~10208-01~9944-01~7516-01~9788-0w24w6~7860-1~8100-1&thread=0&v=17&marker=51938) and [225px with no transition](https://profiler.firefox.com/from-url/https%3A%2F%2Ffirefox-ci-tc.services.mozilla.com%2Fapi%2Fqueue%2Fv1%2Ftask%2FEoTvRJBgRLyqKn5m3D3WFg%2Fartifacts%2Fpublic%2Ftest_info%2Fprofile_browser_bug585785.js.json.gz/marker-chart/?globalTrackOrder=cwe0ab761549382&hiddenGlobalTracks=1w8&hiddenLocalTracksByPid=8508-02w47wb~9008-01~3492-01~10108-01~7076-01~9228-01~10208-01~9944-01~7516-01~9788-0w24w6~7860-1~8100-1&thread=0&v=17&marker=51987).
> - Reproduced locally on Linux, opt build, headless: `--setpref ui.prefersReducedMotion=1` plus a layout flush after `addTab` timed out 6 of 6 runs without the fix, 0 of 6 with it.
> - With the fix, 3 of 3 plain runs and 3 of 3 widened runs passed; `--verify` passes with and without the pref.

The debugging story isn't in the test plan, where it would get in the way of reviewing. I can still share some of the stories worth sharing [as](/post/2026/11/23/Debugging-a-Windows-crash-that-left-no-crash-report.html) [blog](/post/2026/11/25/Debugging-an-intermittent-failure-that-never-reproduced-locally.html) [posts](/post/2026/12/07/Reproducing-CI-only-failures-on-a-fast-workstation.html).

The patches that reach reviewers fix the failures seen in CI, with the proof right there in the test plan. Trusting them takes a glance rather than an investigation, and that helps test fixes flow quickly.

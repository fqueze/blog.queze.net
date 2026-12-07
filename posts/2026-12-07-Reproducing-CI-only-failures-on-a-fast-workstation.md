---
title: "Reproducing CI-only failures on a fast Linux machine"
date: 2026-12-07T19:01:00
category: Mozilla
tags: [testing, debugging]
---
When a test fails in CI but not on my workstation, these are the commands I use to make my machine behave more like a CI machine.

## Run the test many times

`--verify` is what the Test Verify job runs: the test 10 times in one browser, 5 times in a fresh browser each time, then all of that again in chaos mode.

```sh
./mach test --verify <test>
```

`--run-until-failure` keeps running the test until it fails, up to the `--repeat` count:

```sh
./mach mochitest --run-until-failure --repeat 100 <test>
```

The chaos mode of `--verify` (`MOZ_CHAOSMODE=0xfb`) randomizes everything except timers. To randomize thread, network and timer scheduling instead:

```sh
MOZ_CHAOSMODE=0x7 ./mach test <test>
```

## A slow CPU

Run Firefox on only 2 cores:

```sh
taskset -c 0,1 ./mach test <test>
```

To also keep these 2 cores busy, without loading the rest of the machine, start 3 busy loops on them first:

```sh
for i in 1 2 3; do taskset -c 0,1 sh -c 'while :; do :; done' & done
taskset -c 0,1 ./mach test <test>
kill $(jobs -p)
```

## A slow disk

Delay every `fsync` by 300 ms using `strace`:

```sh
./mach test --debugger=strace --debugger-args="-f -o /dev/null -e trace=fsync,fdatasync -e inject=fsync,fdatasync:delay_exit=300000" <test>
```

Expect timeouts in tests that write to disk many times. Note: `strace` uses ptrace, so crash reporting and ASan's LeakSanitizer, which also need ptrace, won't work.

## How I found the slow disk trick

Before landing the [repeat jobs](/post/2026/11/28/Every-mochitest-can-now-run-alone-and-twice-in-a-row.html), [`browser_private_ls.js`](https://searchfox.org/firefox-main/source/dom/localstorage/test/browser_private_ls.js) failed in 3 of the 4 Linux opt jobs of my last try push that ran it. This rate was high enough to make me think my patches had caused it, so I asked an agent to fix it.

The test waits for a private window's localStorage database to appear on disk, then reads its first 100 bytes to check that they are encrypted. Locally, it passed 20 times out of 20, and also on a single core and in chaos mode. The agent figured out that the check could only fail if the file was still empty when the test read it, and measured that locally the file stays empty for only 0.3 ms. Then it wrote:

> The async read lands well after the 0.3 ms window locally. Widening the native side instead: delaying `fsync`/`fdatasync` with `strace` fault injection, which mimics a slow CI disk.

I knew `strace` as a great tool to see which system calls a program makes. I had no idea it could also change what they do. With the delay, the test failed every time: SQLite creates the file empty, and writes to it only after an `fsync`. [The fix](https://phabricator.services.mozilla.com/D344801) waits for the 100 bytes, and its test plan included the `strace` command. My patches had nothing to do with it: it was the existing [bug 2049638](https://bugzilla.mozilla.org/show_bug.cgi?id=2049638 "Bug 2049638 - High frequency dom/localstorage/test/browser_private_ls.js | single tracking bug").

The reviewer, Arnaud Bienner, [replied](https://phabricator.services.mozilla.com/D344801#11993229):

> Probably worth running our tests with `inject=fsync,fdatasync:delay_exit=300000` to see if it triggers similar failures (I didn't know about this option: this looks really useful!)

## Running all the mochitests with a slow disk

I agreed, and was curious. I pushed the browser-chrome mochitests to try on Linux opt with every `fsync` delayed, and 74 tests failed. With more try pushes, also on debug builds, I found:

- **40 to ignore:** they only exceeded the timeout threshold, which is expected when every `fsync` takes 300 ms. A few crash reporter tests also failed because of ptrace.
- **[17 clearly worth fixing](https://bugzilla.mozilla.org/show_bug.cgi?id=2101167 "Bug 2101167 - [meta] Fix the tests that fail when fsync is slow"):** [13 tests](https://bugzilla.mozilla.org/buglist.cgi?bug_id=2017266,1313136,2100963,2100964,1242115,2100965,1775754,2100970,2100971,2100979,1942953,2100982,2100985 "13 bugs") and [4 Firefox bugs](https://bugzilla.mozilla.org/buglist.cgi?bug_id=2100988,2100991,2100992,2100994 "4 bugs"). A few interesting examples:
  - [Starter prompts weren't loaded](https://bugzilla.mozilla.org/show_bug.cgi?id=2100992 "Bug 2100992 - Smart Window sidebar doesn't load starter prompts for a tab while another tab's reply is still generating") for a Smart Window tab while another tab's reply was generating. [`browser_starters_sidebar_loading.js`](https://tests.firefox.dev/test.html?test=browser%2Fcomponents%2Faiwindow%2Fui%2Ftest%2Fbrowser%2Fstarters%2Fbrowser_starters_sidebar_loading.js) failed up to 11.6% of the time on Linux, and the cause was a Firefox bug rather than a test bug.
  - [History notified](https://bugzilla.mozilla.org/show_bug.cgi?id=2100988 "Bug 2100988 - History notifies pages-rank-changed before committing the inserted visit") that a page's ranking changed before storing the visit, so any code reacting to that notification could read the database too early. [`browser_JourneyManager.js`](https://tests.firefox.dev/test.html?test=browser%2Fcomponents%2Faiwindow%2Fmodels%2Ftests%2Fbrowser%2Fbrowser_JourneyManager.js) failed up to 3.4% of the time because of it.
  - [Intermittent since 2016](https://bugzilla.mozilla.org/show_bug.cgi?id=1242115 "Bug 1242115 - Intermittent e10s browser_crashedTabs.js | Test timed out"), [`browser_crashedTabs.js`](https://tests.firefox.dev/test.html?test=browser%2Fcomponents%2Fsessionstore%2Ftest%2Fbrowser_crashedTabs.js) failed every time with the delay, and [the fix](https://phabricator.services.mozilla.com/D348607) was a missing `await`.
- **28 more to investigate later:** the failure didn't reproduce locally with the delay alone, or also reproduced without it. A delay can make a test fail even when what it really needs to wait for isn't disk I/O, so these need more investigation.

To run the mochitests this way on try, make `testing/mochitest/runtests.py` run Firefox under `strace` when no debugger is given, by adding an `else` branch [where it sets `debug_args`](https://searchfox.org/firefox-main/rev/bc2fd94327402b85e44e1b47866d88fd420b0b05/testing/mochitest/runtests.py#2984-2986):

```python
else:
    debug_args = ["strace", "-f", "--seccomp-bpf", "-o", "/dev/null",
                  "-e", "trace=fsync,fdatasync",
                  "-e", "inject=fsync,fdatasync:delay_exit=300000"]
```

Then push to try, selecting only Linux jobs that aren't ASan. The test docker images [now include `strace`](https://bugzilla.mozilla.org/show_bug.cgi?id=2100983 "Bug 2100983 - Add strace to the Ubuntu 24.04 test docker image"), so these try pushes no longer need to rebuild them.

Slow disks are now one more source of intermittent failures that we can reproduce, and fix.

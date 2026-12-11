#!/usr/bin/env python3
"""Print and summarize Gradle Android instrumentation XML reports."""
from __future__ import annotations

import os
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOTS = (
    Path("source/android/app/build/outputs/androidTest-results/connected/debug"),
    Path("source/android/app/build/outputs/androidTest-results/connected"),
)

reports: list[Path] = []
for root in ROOTS:
    if root.exists():
        reports.extend(root.rglob("TEST-*.xml"))
reports = sorted(set(reports))

if not reports:
    print("ERROR: no Android app instrumentation TEST-*.xml report was found.", file=sys.stderr)
    sys.exit(2)

total = {"tests": 0, "failures": 0, "errors": 0, "skipped": 0}
case_lines: list[str] = []
summary_lines = ["### Android instrumentation case results", ""]

for report in reports:
    try:
        root = ET.parse(report).getroot()
    except (ET.ParseError, OSError) as exc:
        print(f"ERROR: cannot parse {report}: {exc}", file=sys.stderr)
        sys.exit(2)

    suites = [root] if root.tag == "testsuite" else list(root.iter("testsuite"))
    if not suites:
        suites = [root]

    report_counts = {"tests": 0, "failures": 0, "errors": 0, "skipped": 0}
    for suite in suites:
        for key in report_counts:
            try:
                report_counts[key] += int(suite.attrib.get(key, "0"))
            except ValueError:
                pass

    for key in total:
        total[key] += report_counts[key]

    summary_lines.append(f"**{report}** — tests: {report_counts['tests']}, failures: {report_counts['failures']}, errors: {report_counts['errors']}, skipped: {report_counts['skipped']}")

    for case in root.iter("testcase"):
        name = case.attrib.get("name", "<unnamed>")
        classname = case.attrib.get("classname", "")
        if case.find("failure") is not None:
            status = "FAIL"
            detail = case.find("failure")
        elif case.find("error") is not None:
            status = "ERROR"
            detail = case.find("error")
        elif case.find("skipped") is not None:
            status = "SKIP"
            detail = case.find("skipped")
        else:
            status = "PASS"
            detail = None
        suffix = ""
        if detail is not None:
            message = detail.attrib.get("message", "") or (detail.text or "").strip()
            suffix = " — " + " ".join(message.split())[:1200] if message else ""
        line = f"{status}: {classname}.{name}{suffix}"
        print(line)
        summary_lines.append("- " + line)

print(
    "ANDROID_INSTRUMENTATION_SUMMARY "
    + " ".join(f"{key}={value}" for key, value in total.items())
)
summary_lines.extend([
    "",
    "**Total:** " + ", ".join(f"{key}={value}" for key, value in total.items()),
])
summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
if summary_path:
    with open(summary_path, "a", encoding="utf-8") as stream:
        stream.write("\n".join(summary_lines) + "\n")

if total["tests"] == 0:
    print("ERROR: XML reports contained no test cases.", file=sys.stderr)
    sys.exit(2)
if total["failures"] or total["errors"]:
    sys.exit(1)

import json
import os
import sys
from pathlib import Path
from xml.etree import ElementTree


def summarize_tests(report):
    try:
        cases = ElementTree.parse(report).iter("testcase")
    except FileNotFoundError:
        return {"counts": None, "failed_tests": [], "report_status": "missing"}
    except ElementTree.ParseError:
        return {"counts": None, "failed_tests": [], "report_status": "invalid"}

    counts = {"passed": 0, "failed": 0, "skipped": 0}
    failed_tests = []
    for case in cases:
        if case.find("failure") is not None or case.find("error") is not None:
            counts["failed"] += 1
            source = case.get("file") or case.get("classname")
            if source and Path(source).is_absolute():
                try:
                    source = str(Path(source).relative_to(Path.cwd()))
                except ValueError:
                    source = Path(source).name
            failed_tests.append({"name": case.get("name"), "file": source})
        elif case.find("skipped") is not None:
            counts["skipped"] += 1
        else:
            counts["passed"] += 1

    return {"counts": counts, "failed_tests": failed_tests, "report_status": "available"}


def main(report_dir, output):
    env = os.environ
    repository_url = f"{env['GITHUB_SERVER_URL']}/{env['GITHUB_REPOSITORY']}"
    run_url = f"{repository_url}/actions/runs/{env['GITHUB_RUN_ID']}"
    package = json.loads(Path("package.json").read_text(encoding="utf-8"))
    phases = ("unit", "all-engines", "release", "release-panel")
    summary = {
        "schema_version": 1,
        "repository": env["GITHUB_REPOSITORY"],
        "candidate_sha": env["QA_CANDIDATE_SHA"],
        "tested_sha": env["GITHUB_SHA"],
        "version": package["version"],
        "run_id": env["GITHUB_RUN_ID"],
        "run_attempt": int(env["GITHUB_RUN_ATTEMPT"]),
        "run_url": f"{run_url}/attempts/{env['GITHUB_RUN_ATTEMPT']}",
        "runner_os": env["RUNNER_OS"],
        "coverage_mode": "fixture",
        "status": env["QA_JOB_STATUS"],
        "steps": json.loads(env["QA_STEPS"]),
        "diagnostics_url": env.get("QA_DIAGNOSTICS_URL") or None,
        "phases": {phase: summarize_tests(report_dir / f"{phase}.xml") for phase in phases},
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))

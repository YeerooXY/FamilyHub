"""Runs the server tests and fails only on a failure that is not already known.

The known failures fail the same way on release 2.1.2 (checked 1 Dec 2026): they need Linux file flags, a CPU count or a
tool this machine lacks. Fix one, then delete its line here. Usage: python scripts/run-server-tests.py [file pattern]
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
KNOWN = {
    'test_movie_audio_tracks.SearchOnlyParents.test_files_open_through_folders_that_only_allow_passing_through',
    'test_music_progressive.MixTests.test_file_analysis_keeps_full_grid_across_bounded_windows',
    'test_music_progressive.MixTests.test_known_tempo_clicks_and_silence',
    'test_music_progressive.Coordinator.test_eight_foreground_listeners_can_prepare_together_and_ninth_waits',
    'test_play_on_demand.ListenerAdmissionTests.test_windows_preview_waits_for_two_segments_or_endlist',
    'test_server_work.EnabledWorkerTests.test_enabled_slots_report_scans_and_tagger_then_return_to_idle',
    'test_server_work.ServerWorkTests.test_worker_api_keeps_real_idle_slots_and_reports_encoder_occupancy',
    'test_server_work.WorkerCapacityTests.test_acquisition_capacity_uses_the_configured_pool_limit',
}

pattern = sys.argv[1] if len(sys.argv) > 1 else 'test_*.py'
suite = unittest.defaultTestLoader.discover(str(ROOT / 'tests'), pattern=pattern, top_level_dir=str(ROOT / 'tests'))
result = unittest.TextTestRunner(verbosity=0, stream=open('nul' if sys.platform == 'win32' else '/dev/null', 'w', encoding='utf-8')).run(suite)
problems = [test.id() for test, _ in result.failures + result.errors]
new = sorted({name for name in problems if not any(name.startswith(known) for known in KNOWN)})
print(f'{result.testsRun} tests, {len(problems)} failing, {len(problems) - len(new)} of them known, {len(new)} new.')
for name in new:
    print('NEW FAILURE:', name)
    for test, text in result.failures + result.errors:
        if test.id() == name:
            print(text.strip().splitlines()[-1][:300])
sys.exit(1 if new else 0)

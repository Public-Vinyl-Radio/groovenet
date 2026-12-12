import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import check

GOOD = {
    "security_opt": ["no-new-privileges:true"],
    "cap_drop": ["ALL"],
    "mem_limit": "100",
    "read_only": True,
    "user": "1001",
}


def svc(**extra):
    return {**GOOD, **extra}


class CheckServiceTest(unittest.TestCase):
    def test_hardened_service_passes(self):
        self.assertEqual(check.check_service("db", svc()), [])

    def test_app_may_publish(self):
        ports = [{"published": "3000", "target": 3000}]
        self.assertEqual(check.check_service("app", svc(ports=ports)), [])

    def test_proxy_may_publish(self):
        ports = [{"published": "3000", "target": 3000}]
        self.assertEqual(check.check_service("proxy", svc(ports=ports)), [])

    def test_app_colour_publishing_fails(self):
        ports = [{"published": "3000", "target": 3000}]
        out = check.check_service("app-blue", svc(ports=ports))
        self.assertIn("only app or proxy may", out[0])

    def test_other_service_publishing_fails(self):
        ports = [{"published": "5432", "target": 5432}]
        out = check.check_service("db", svc(ports=ports))
        self.assertEqual(len(out), 1)
        self.assertIn("5432", out[0])

    def test_unpublished_target_is_reported(self):
        out = check.check_service("db", svc(ports=[{"target": 5432}]))
        self.assertIn("5432", out[0])

    def test_host_network_fails(self):
        out = check.check_service("db", svc(network_mode="host"))
        self.assertIn("network_mode: host", out[0])

    def test_docker_socket_fails_everywhere(self):
        vol = [{"type": "bind", "source": "/var/run/docker.sock"}]
        self.assertIn("Docker socket", check.check_service("db", svc(volumes=vol))[0])
        exempt = {"profiles": ["players"], "volumes": vol}
        self.assertIn("Docker socket", check.check_service("p", exempt)[0])

    def test_named_volume_is_fine(self):
        vol = [{"type": "volume", "source": "db_data"}]
        self.assertEqual(check.check_service("db", svc(volumes=vol)), [])

    def test_privileged_fails(self):
        self.assertIn("privileged", check.check_service("db", svc(privileged=True))[0])

    def test_missing_hardening_fails(self):
        out = check.check_service("db", {})
        self.assertEqual(len(out), 5)
        self.assertTrue(any("read_only" in m for m in out))
        self.assertTrue(any("runs as root" in m for m in out))

    def test_read_only_must_be_true(self):
        out = check.check_service("db", svc(read_only=False))
        self.assertEqual(out, ["missing read_only: true"])

    def test_cap_drop_case_insensitive(self):
        self.assertEqual(check.check_service("db", svc(cap_drop=["all"])), [])

    def test_players_profile_is_exempt_from_ports_and_hardening(self):
        player = {"profiles": ["players"], "network_mode": "host", "ports": [{"target": 1}]}
        self.assertEqual(check.check_service("player-engine-a", player), [])


class UserRuleTest(unittest.TestCase):
    def dockerfile(self, text):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "Dockerfile"
        path.write_text(text)
        return path

    def test_last_user_of_a_single_stage(self):
        path = self.dockerfile("FROM python:3\nUSER app\nCMD x\n")
        self.assertEqual(check.dockerfile_user(path, None), "app")

    def test_no_user_means_root(self):
        path = self.dockerfile("FROM python:3\nCMD x\n")
        self.assertIsNone(check.dockerfile_user(path, None))

    def test_target_stage_inherits_from_its_base_stage(self):
        path = self.dockerfile(
            "FROM node AS os\nUSER 1001\nFROM os AS base\nFROM base AS runner\nCMD x\n"
            "FROM node AS other\nCMD y\n"
        )
        self.assertEqual(check.dockerfile_user(path, "runner"), "1001")
        self.assertIsNone(check.dockerfile_user(path, "other"))

    def test_a_later_user_wins_and_root_can_be_restored(self):
        path = self.dockerfile("FROM a\nUSER app\nRUN x\nUSER root\n")
        self.assertEqual(check.dockerfile_user(path, None), "root")

    def test_from_flags_and_case(self):
        path = self.dockerfile("from --platform=linux/amd64 img as Build\nuser 7\n")
        self.assertEqual(check.dockerfile_user(path, "build"), "7")

    def test_is_root_user(self):
        for root in (None, "", "root", "0", "0:0", "root:root", " 0 "):
            self.assertTrue(check.is_root_user(root), root)
        for other in ("1001", "postgres", "1001:1001", "groovenet"):
            self.assertFalse(check.is_root_user(other), other)

    def test_compose_user_beats_dockerfile(self):
        path = self.dockerfile("FROM a\nUSER root\n")
        build = {"context": str(path.parent)}
        self.assertEqual(check.effective_user({"user": "postgres", "build": build}), "postgres")
        self.assertTrue(check.is_root_user(check.effective_user({"build": build})))

    def test_stock_image_without_user_is_root(self):
        self.assertIsNone(check.effective_user({"image": "redis"}))

    def test_service_running_as_root_fails_unless_relaxed(self):
        self.assertEqual(check.check_service("db", svc()), [])
        self.assertEqual(check.check_service("db", {**svc(user="0")}, relaxed=True), [])
        out = check.check_service("db", svc(user="root"))
        self.assertIn("runs as root", out[0])

    def test_non_root_and_volume_perms_pass(self):
        self.assertEqual(check.check_service("db", svc(user="postgres")), [])
        self.assertEqual(check.check_service("volume-perms", svc(user="0:0")), [])

    def test_dockerfile_target_is_used(self):
        path = self.dockerfile("FROM a@sha256:1 AS runner\nUSER app\nFROM a@sha256:1 AS dev\n")
        build = {"context": str(path.parent), "target": "dev"}
        service = {k: v for k, v in svc(build=build).items() if k != "user"}
        out = check.check_service("app", service)
        self.assertIn("runs as root", out[0])


class PinnedImageTest(unittest.TestCase):
    def dockerfile(self, text):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "Dockerfile"
        path.write_text(text)
        return path

    def test_digest_pinned_from_passes(self):
        path = self.dockerfile("FROM python:3.13-slim@sha256:abc\n")
        self.assertEqual(check.unpinned_from(path), [])

    def test_unpinned_external_from_is_reported(self):
        path = self.dockerfile("FROM python:3.13-slim\nFROM node@sha256:1 AS n\n")
        self.assertEqual(check.unpinned_from(path), ["python:3.13-slim"])

    def test_stage_references_and_scratch_need_no_digest(self):
        path = self.dockerfile(
            "FROM node@sha256:1 AS base\nFROM base AS build\nFROM scratch\nFROM Build AS out\n"
        )
        self.assertEqual(check.unpinned_from(path), [])

    def test_stock_image_must_carry_a_digest(self):
        out = check.check_service("db", svc(image="redis:7-alpine"))
        self.assertEqual(out, ["image redis:7-alpine is not pinned by digest"])
        self.assertEqual(check.check_service("db", svc(image="redis:7@sha256:abc")), [])

    def test_our_own_release_images_are_exempt(self):
        image = "ghcr.io/public-vinyl-radio/webapp:v1.2.3"
        self.assertEqual(check.check_service("app", svc(image=image)), [])

    def test_a_built_service_with_an_unpinned_from_fails(self):
        path = self.dockerfile("FROM python:3.14-slim\n")
        build = {"context": str(path.parent)}
        out = check.check_service("ga-service", svc(build=build))
        self.assertEqual(len(out), 1)
        self.assertIn("python:3.14-slim", out[0])

    def test_a_pinned_build_passes(self):
        path = self.dockerfile("FROM python:3.14-slim@sha256:abc\n")
        build = {"context": str(path.parent)}
        self.assertEqual(check.check_service("ga-service", svc(build=build)), [])


class CheckConfigTest(unittest.TestCase):
    def test_collects_only_failing_services(self):
        config = {"services": {"ok": svc(), "bad": {}}}
        self.assertEqual(list(check.check_config(config)), ["bad"])

    def test_dev_relaxes_only_the_app(self):
        root = svc(user="root", read_only=False)
        config = {"services": {"app": root, "db": root}}
        self.assertEqual(list(check.check_config(config)), ["app", "db"])
        self.assertEqual(list(check.check_config(config, dev=True)), ["db"])

    def test_empty_config(self):
        self.assertEqual(check.check_config({}), {})


class RenderTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def test_render_passes_files_and_parses_json(self):
        done = subprocess.CompletedProcess([], 0, stdout='{"services": {}}', stderr="")
        with mock.patch("subprocess.run", return_value=done) as run:
            config = check.render(self.dir, ["a.yml", "b.yml"])
        self.assertEqual(config, {"services": {}})
        cmd = run.call_args.args[0]
        self.assertEqual(cmd.count("-f"), 2)
        self.assertIn("--profile", cmd)

    def test_render_failure_raises(self):
        done = subprocess.CompletedProcess([], 1, stdout="", stderr="boom")
        with mock.patch("subprocess.run", return_value=done):
            with self.assertRaisesRegex(RuntimeError, "boom"):
                check.render(self.dir, ["a.yml"])

    def test_temporary_env_file_is_removed(self):
        seen = {}

        def fake_run(*args, **kwargs):
            seen["exists"] = (self.dir / ".env").exists()
            return subprocess.CompletedProcess([], 0, stdout="{}", stderr="")

        with mock.patch("subprocess.run", side_effect=fake_run):
            check.render(self.dir, ["a.yml"])
        self.assertTrue(seen["exists"])
        self.assertFalse((self.dir / ".env").exists())

    def test_existing_env_file_is_kept(self):
        (self.dir / ".env").write_text("A=1")
        done = subprocess.CompletedProcess([], 0, stdout="{}", stderr="")
        with mock.patch("subprocess.run", return_value=done):
            check.render(self.dir, ["a.yml"])
        self.assertEqual((self.dir / ".env").read_text(), "A=1")


class MainTest(unittest.TestCase):
    def run_main(self, config):
        with mock.patch.object(check, "render", return_value=config):
            with mock.patch("builtins.print"):
                return check.main(["--compose-dir", "/x"])

    def test_passes_on_clean_config(self):
        self.assertEqual(self.run_main({"services": {"db": svc(user="postgres")}}), 0)

    def test_dev_combos_relax_the_dev_app(self):
        seen = []

        def fake_render(_dir, files):
            seen.append(files)
            return {"services": {"app": svc(user="root", read_only=False)}}

        with mock.patch.object(check, "render", side_effect=fake_render):
            with mock.patch("builtins.print") as out:
                code = check.main(["--compose-dir", "/x"])
        self.assertEqual(code, 1)
        failed = [c.args[0] for c in out.call_args_list if c.args[0].startswith("FAIL")]
        self.assertFalse(any(any(d in f for d in check.DEV_COMBOS) for f in failed))
        self.assertTrue(any("base" in f for f in failed))

    def test_fails_on_violation(self):
        self.assertEqual(self.run_main({"services": {"db": {}}}), 1)


class WrapperExceptionTest(unittest.TestCase):
    def wrapper(self, **patch):
        return svc(image="wrapper-v2:1.0.0-local-amd64", profiles=["lossless"],
                   cap_add=["SYS_ADMIN", "SYS_CHROOT"], security_opt=["apparmor:unconfined"],
                   platform="linux/amd64", pull_policy="never", **patch)

    def test_exact_local_wrapper_is_allowed(self):
        self.assertEqual(check.check_service("gamdl-wrapper", self.wrapper()), [])

    def test_arm64_local_wrapper_is_allowed(self):
        config = {**self.wrapper(), "image": "wrapper-v2:1.0.0-local-arm64", "platform": "linux/arm64"}
        self.assertEqual(check.check_service("gamdl-wrapper", config), [])
        self.assertTrue(check.check_service("gamdl-wrapper", {**config, "platform": "linux/amd64"}))

    def test_wrapper_exception_does_not_waive_other_rules(self):
        config = self.wrapper()
        for patch in ({"cap_add": ["SYS_ADMIN", "SYS_CHROOT", "SYS_PTRACE"]}, {"security_opt": []},
                      {"platform": "linux/arm64"}, {"pull_policy": "always"}, {"ports": [{"published": "80"}]},
                      {"read_only": False}, {"user": "0"}, {"mem_limit": None}):
            with self.subTest(patch=patch):
                self.assertTrue(check.check_service("gamdl-wrapper", {**config, **patch}))

    def test_exception_is_exact_service_profile_and_image(self):
        config = self.wrapper()
        self.assertTrue(check.check_service("other-wrapper", config))
        for patch in ({"profiles": ["all", "lossless"]}, {"image": "wrapper-v2:local"}):
            self.assertTrue(check.check_service("gamdl-wrapper", {**config, **patch}))


if __name__ == "__main__":
    unittest.main()

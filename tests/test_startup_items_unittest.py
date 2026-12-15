import hashlib
import os
import plistlib
import subprocess

import pytest
from pydantic import ValidationError

from officekit.engines import engine_startup_items as engine
from officekit.engines.engine_startup_items import (
    StartupItemChangeRequest, StartupItemsEngine, admin_script, app_name, applescript_string,
    parse_codesign_publisher, parse_launchctl_list, parse_print_disabled)


UID = 501
TOKEN = 'grant-token'
CODESIGN_GOOGLE = ('Executable=/x\nIdentifier=com.google.Keystone\nAuthority=Developer ID Application: Google LLC (EQHXZ8M8AV)\n'
                   'Authority=Developer ID Certification Authority\nAuthority=Apple Root CA\nTeamIdentifier=EQHXZ8M8AV\n')


def done(argv, code=0, stdout='', stderr=''):
    return subprocess.CompletedProcess(argv, code, stdout, stderr)


class FakeLaunchd:
    """A runner that stands in for launchctl and codesign, keeping enabled and loaded state."""

    def __init__(self, disabled=None, loaded=None, publisher_output=CODESIGN_GOOGLE):
        self.disabled = dict(disabled or {})
        self.loaded = set(loaded or ())
        self.labels_by_plist = {}
        self.calls = []
        self.fail = {}
        self.publisher_output = publisher_output
        self.old_format = False

    def __call__(self, argv, **kwargs):
        assert kwargs.get('shell') is False
        assert kwargs['env'] == {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'}
        self.calls.append((list(argv), kwargs['timeout']))
        if argv[0] == '/usr/bin/codesign':
            return done(argv, 0, '', self.publisher_output)
        assert argv[0] == '/bin/launchctl', argv
        verb = argv[1]
        if verb in self.fail:
            outcome = self.fail[verb]
            if isinstance(outcome, BaseException):
                raise outcome
            return done(argv, outcome[0], '', outcome[1])
        if verb == 'print-disabled':
            word = (lambda off: 'true' if off else 'false') if self.old_format else (lambda off: 'disabled' if off else 'enabled')
            body = ''.join(f'\t"{label}" => {word(off)}\n' for label, off in self.disabled.items())
            return done(argv, 0, f'disabled services = {{\n{body}}}\nlogin item associations = {{\n}}\n')
        if verb == 'list':
            return done(argv, 0, 'PID\tStatus\tLabel\n' + ''.join(f'-\t0\t{label}\n' for label in sorted(self.loaded)))
        if verb in ('enable', 'disable'):
            self.disabled[argv[2].split('/', 2)[2]] = verb == 'disable'
            return done(argv)
        if verb == 'bootstrap':
            self.loaded.add(self.labels_by_plist[argv[3]])
            return done(argv)
        if verb == 'bootout':
            self.loaded.discard(self.labels_by_plist[argv[3]])
            return done(argv)
        raise AssertionError(argv)

    def verbs(self):
        return [argv[1] for argv, _ in self.calls if argv[0] == '/bin/launchctl']


def write_plist(folder, filename, **values):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / filename
    path.write_bytes(plistlib.dumps(values))
    return path


def item_id(path):
    return hashlib.sha256(os.path.realpath(path).encode()).hexdigest()[:32]


@pytest.fixture
def tree(tmp_path):
    user = tmp_path / 'home' / 'Library' / 'LaunchAgents'
    system = tmp_path / 'Library' / 'LaunchAgents'
    program = tmp_path / 'Applications' / 'Google Chrome.app' / 'Contents' / 'MacOS' / 'updater'
    program.parent.mkdir(parents=True)
    program.write_text('#!/bin/sh\n')
    tool = tmp_path / 'bin' / 'tool'
    tool.parent.mkdir()
    tool.write_text('')
    return {'user': user, 'system': system, 'program': str(program), 'tool': str(tool), 'root': tmp_path}


def make(tree, fake, **overrides):
    options = dict(native_token=TOKEN, folders=[(str(tree['user']), 'user'), (str(tree['system']), 'all')],
                   runner=fake, uid=UID, clock=lambda: 1234.5)
    options.update(overrides)
    service = StartupItemsEngine(**options)
    return service


def register(fake, path, label):
    fake.labels_by_plist[os.path.realpath(path)] = label


# Parsers

def test_parse_print_disabled_both_formats_and_garbage():
    text = ('disabled services = {\n\t"com.google.keystone.agent" => disabled\n\t"com.example.on" => enabled\n'
            '\t"org.old.off" => true\n\t"org.old.on" => false\n'
            'garbage line\n\t"unterminated => disabled\n\t"x" => maybe\n}\n')
    assert parse_print_disabled(text) == {'com.google.keystone.agent': True, 'com.example.on': False,
                                          'org.old.off': True, 'org.old.on': False}
    assert parse_print_disabled('') == {}
    assert parse_print_disabled(None) == {}


def test_parse_launchctl_list_skips_header_and_garbage():
    text = ('PID\tStatus\tLabel\n123\t0\tcom.example.running\n-\t78\tcom.example.stopped\n-\t-9\tcom.example.killed\n'
            'nonsense\nabc\t0\tcom.bad.pid\n-\tx\tcom.bad.status\n-\t0\t\n1\t2\t3\t4\n')
    assert parse_launchctl_list(text) == {'com.example.running', 'com.example.stopped', 'com.example.killed'}
    assert parse_launchctl_list(None) == set()


def test_parse_codesign_publisher():
    assert parse_codesign_publisher(CODESIGN_GOOGLE) == 'Google LLC'
    assert parse_codesign_publisher('Authority=Developer ID Application: Acme, Inc.\n') == 'Acme, Inc.'
    assert parse_codesign_publisher('Authority=Software Signing\nTeamIdentifier=not set\n') is None
    assert parse_codesign_publisher('code object is not signed at all') is None


def test_app_name():
    assert app_name('/Applications/Google Chrome.app/Contents/MacOS/x') == 'Google Chrome'
    assert app_name('/Applications/Outer.app/Contents/Library/Inner.app/Contents/MacOS/x') == 'Outer'
    assert app_name('/usr/local/bin/tool') is None
    assert app_name('/Applications/Bare.app') is None


# Listing

def test_lists_user_and_all_scopes_with_filters(tree):
    fake = FakeLaunchd(loaded={'com.google.keystone.agent'})
    write_plist(tree['user'], 'com.google.keystone.agent.plist', Label='com.google.keystone.agent',
                ProgramArguments=[tree['program'], '--agent'])
    write_plist(tree['system'], 'org.example.tool.plist', Label='org.example.tool', Program=tree['tool'])
    write_plist(tree['user'], 'com.apple.hidden.plist', Label='com.apple.hidden', Program=tree['tool'])
    write_plist(tree['user'], 'nolabel.plist', Program=tree['tool'])
    write_plist(tree['user'], 'numberlabel.plist', Label=7, Program=tree['tool'])
    (tree['user'] / 'bad.plist').write_text('not a plist <<<')
    (tree['user'] / 'notes.txt').write_bytes(plistlib.dumps({'Label': 'org.txt'}))
    big = write_plist(tree['user'], 'big.plist', Label='org.big', Program=tree['tool'],
                      Padding='x' * (engine.MAX_PLIST_BYTES + 10))
    assert big.stat().st_size > engine.MAX_PLIST_BYTES
    target = write_plist(tree['root'] / 'elsewhere', 'org.linked.plist', Label='org.linked', Program=tree['tool'])
    os.symlink(target, tree['user'] / 'org.linked.plist')
    service = make(tree, fake)

    result = service.list()

    assert result.checkedAt == 1234.5
    by_label = {item.label: item for item in result.items}
    assert set(by_label) == {'com.google.keystone.agent', 'org.example.tool'}
    chrome = by_label['com.google.keystone.agent']
    assert chrome.id == item_id(tree['user'] / 'com.google.keystone.agent.plist')
    assert (chrome.scope, chrome.name, chrome.publisher, chrome.program) == ('user', 'Google Chrome', 'Google LLC', tree['program'])
    assert (chrome.enabled, chrome.loaded, chrome.broken, chrome.switchable) == (True, True, False, True)
    tool = by_label['org.example.tool']
    assert (tool.scope, tool.name, tool.loaded) == ('all', 'org.example.tool', False)


def test_never_lists_launch_daemons_by_default(tmp_path):
    service = StartupItemsEngine(home=str(tmp_path))
    folders = service._folders()
    assert folders == [(str(tmp_path / 'Library' / 'LaunchAgents'), 'user'), ('/Library/LaunchAgents', 'all')]
    assert not any('LaunchDaemons' in folder for folder, _ in folders)


def test_no_io_in_constructor():
    def runner(*args, **kwargs):
        raise AssertionError('no command at construction')
    StartupItemsEngine(runner=runner, home='/nonexistent-home')
    assert isinstance(engine.startup_items, StartupItemsEngine)


def test_broken_program_and_missing_program(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], 'org.gone.plist', Label='org.gone', Program=str(tree['root'] / 'missing' / 'Gone.app' / 'x'))
    write_plist(tree['user'], 'org.none.plist', Label='org.none')
    items = {item.label: item for item in make(tree, fake).list().items}
    assert items['org.gone'].broken and items['org.gone'].publisher is None and items['org.gone'].name == 'Gone'
    assert items['org.none'].broken and items['org.none'].program is None and items['org.none'].name == 'org.none'
    assert not any(argv[0] == '/usr/bin/codesign' for argv, _ in fake.calls)


def test_publisher_cached_per_program(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], 'a.plist', Label='org.a', Program=tree['program'])
    write_plist(tree['user'], 'b.plist', Label='org.b', ProgramArguments=[tree['program']])
    service = make(tree, fake)
    service.list()
    service.list()
    codesign = [(argv, timeout) for argv, timeout in fake.calls if argv[0] == '/usr/bin/codesign']
    assert codesign == [(['/usr/bin/codesign', '-dv', '--verbose=2', tree['program']], 3)]


def test_publisher_failure_is_none(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], 'a.plist', Label='org.a', Program=tree['program'])
    calls = []

    def runner(argv, **kwargs):
        if argv[0] == '/usr/bin/codesign':
            calls.append(argv)
            raise subprocess.TimeoutExpired(argv, 3)
        return fake(argv, **kwargs)

    service = make(tree, fake, runner=runner)
    assert service.list().items[0].publisher is None
    service.list()
    assert len(calls) == 1


def test_enabled_precedence(tree):
    fake = FakeLaunchd(disabled={'org.override.off': True, 'org.override.on': False})
    write_plist(tree['user'], '1.plist', Label='org.override.off', Program=tree['tool'])
    write_plist(tree['user'], '2.plist', Label='org.override.on', Program=tree['tool'], Disabled=True)
    write_plist(tree['user'], '3.plist', Label='org.key.off', Program=tree['tool'], Disabled=True)
    write_plist(tree['user'], '4.plist', Label='org.key.none', Program=tree['tool'])
    items = {item.label: item.enabled for item in make(tree, fake).list().items}
    assert items == {'org.override.off': False, 'org.override.on': True, 'org.key.off': False, 'org.key.none': True}
    fake.old_format = True
    items = {item.label: item.enabled for item in make(tree, fake).list().items}
    assert items['org.override.off'] is False and items['org.override.on'] is True


@pytest.mark.parametrize('failure', [(1, 'Could not print'), OSError('no launchctl'), subprocess.TimeoutExpired('x', 10)])
def test_command_failures_fall_back(tree, failure):
    fake = FakeLaunchd(disabled={'org.key.off': False}, loaded={'org.key.off'})
    fake.fail = {'print-disabled': failure, 'list': failure}
    write_plist(tree['user'], '1.plist', Label='org.key.off', Program=tree['tool'], Disabled=True)
    item = make(tree, fake).list().items[0]
    assert (item.enabled, item.loaded) == (False, False)


def test_unswitchable_labels_are_listed(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], '1.plist', Label='org.with space', Program=tree['tool'])
    write_plist(tree['user'], '2.plist', Label="org.quote'x", Program=tree['tool'])
    write_plist(tree['user'], '3.plist', Label='-leading.dash', Program=tree['tool'])
    items = make(tree, fake).list().items
    assert len(items) == 3 and not any(item.switchable for item in items)


def test_item_cap(tree, monkeypatch):
    monkeypatch.setattr(engine, 'MAX_ITEMS', 2)
    fake = FakeLaunchd()
    for index in range(4):
        write_plist(tree['user'], f'{index}.plist', Label=f'org.n{index}', Program=tree['tool'])
    assert len(make(tree, fake).list().items) == 2


# Switching

def test_set_requires_authorization(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    service = make(tree, fake)
    for credential in ('', 'wrong', None):
        with pytest.raises(PermissionError):
            service.set(item_id(tree['user'] / '1.plist'), False, credential)
    with pytest.raises(PermissionError):
        make(tree, fake, native_token='').set(item_id(tree['user'] / '1.plist'), False, '')
    assert fake.calls == []


def test_set_validates_request_and_unknown_id(tree):
    fake = FakeLaunchd()
    write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    service = make(tree, fake)
    with pytest.raises(FileNotFoundError, match='Startup item not found'):
        service.set('0' * 32, False, TOKEN)
    with pytest.raises(ValidationError):
        service.set('not-hex', False, TOKEN)
    with pytest.raises(ValidationError):
        service.set(item_id(tree['user'] / '1.plist'), 'false', TOKEN)
    with pytest.raises(ValidationError):
        StartupItemChangeRequest(itemId='0' * 32, enabled=True, extra=1)


@pytest.mark.parametrize('label', ['org.with space', 'org.quote"x', "org.quote'x"])
def test_set_refuses_unswitchable(tree, label):
    fake = FakeLaunchd()
    write_plist(tree['user'], '1.plist', Label=label, Program=tree['tool'])
    with pytest.raises(ValueError):
        make(tree, fake).set(item_id(tree['user'] / '1.plist'), False, TOKEN)
    assert not {'enable', 'disable', 'bootstrap', 'bootout'} & set(fake.verbs())


def test_disable_then_enable_exact_argv(tree):
    fake = FakeLaunchd(loaded={'org.a'})
    path = write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    register(fake, path, 'org.a')
    service = make(tree, fake)
    plist = os.path.realpath(path)

    item = service.set(item_id(path), False, TOKEN)
    changes = [(argv, timeout) for argv, timeout in fake.calls if argv[1] in ('enable', 'disable', 'bootstrap', 'bootout')]
    assert changes == [(['/bin/launchctl', 'disable', 'gui/501/org.a'], 10), (['/bin/launchctl', 'bootout', 'gui/501', plist], 10)]
    assert (item.enabled, item.loaded) == (False, False)

    fake.calls.clear()
    item = service.set(item_id(path), True, TOKEN)
    changes = [argv for argv, _ in fake.calls if argv[1] in ('enable', 'disable', 'bootstrap', 'bootout')]
    assert changes == [['/bin/launchctl', 'enable', 'gui/501/org.a'], ['/bin/launchctl', 'bootstrap', 'gui/501', plist]]
    assert (item.enabled, item.loaded) == (True, True)


def test_bootout_of_unloaded_item_is_ok(tree):
    fake = FakeLaunchd()
    fake.fail = {'bootout': (3, 'Boot-out failed: 3: No such process')}
    path = write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    item = make(tree, fake).set(item_id(path), False, TOKEN)
    assert (item.enabled, item.loaded) == (False, False)


def test_bootstrap_already_loaded_code_is_ok(tree):
    fake = FakeLaunchd(disabled={'org.a': True})
    fake.fail = {'bootstrap': (5, 'Bootstrap failed: 5: Input/output error')}
    path = write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    item = make(tree, fake).set(item_id(path), True, TOKEN)
    assert item.enabled is True


def test_bootstrap_other_failure_raises(tree):
    fake = FakeLaunchd(disabled={'org.a': True})
    fake.fail = {'bootstrap': (112, 'Bootstrap failed: 112: Unknown error')}
    path = write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    with pytest.raises(RuntimeError, match='macOS did not allow this change.'):
        make(tree, fake).set(item_id(path), True, TOKEN)


def test_user_scope_permission_failure_does_not_escalate(tree):
    fake = FakeLaunchd()
    fake.fail = {'disable': (1, 'Disable failed: 1: Operation not permitted')}
    admin_calls = []
    path = write_plist(tree['user'], '1.plist', Label='org.a', Program=tree['tool'])
    service = make(tree, fake, admin_runner=lambda argv, **kwargs: admin_calls.append(argv))
    with pytest.raises(RuntimeError, match='macOS did not allow this change.'):
        service.set(item_id(path), False, TOKEN)
    assert admin_calls == []
    assert 'bootout' not in fake.verbs()


def test_all_scope_non_permission_failure_does_not_escalate(tree):
    fake = FakeLaunchd()
    fake.fail = {'disable': (113, 'Disable failed: 113: Could not find specified service')}
    admin_calls = []
    path = write_plist(tree['system'], '1.plist', Label='org.a', Program=tree['tool'])
    with pytest.raises(RuntimeError):
        make(tree, fake, admin_runner=lambda argv, **kwargs: admin_calls.append(argv)).set(item_id(path), False, TOKEN)
    assert admin_calls == []


def test_all_scope_permission_failure_uses_admin_prompt(tree):
    fake = FakeLaunchd(loaded={'org.a'})
    fake.fail = {'disable': (1, 'Disable failed: 1: Operation not permitted')}
    path = write_plist(tree['system'], '1.plist', Label='org.a', Program=tree['tool'])
    plist = os.path.realpath(path)
    admin_calls = []

    def admin_runner(argv, **kwargs):
        admin_calls.append((argv, kwargs))
        fake.disabled['org.a'] = True
        fake.loaded.discard('org.a')
        return done(argv)

    item = make(tree, fake, admin_runner=admin_runner).set(item_id(path), False, TOKEN)

    script = f"'/bin/launchctl' 'disable' 'gui/501/org.a' && '/bin/launchctl' 'bootout' 'gui/501' '{plist}'"
    assert admin_script([['/bin/launchctl', 'disable', 'gui/501/org.a'], ['/bin/launchctl', 'bootout', 'gui/501', plist]]) == script
    assert len(admin_calls) == 1
    argv, kwargs = admin_calls[0]
    assert argv == ['/usr/bin/osascript', '-e', f'do shell script "{script}" with administrator privileges']
    assert kwargs['timeout'] == 180 and kwargs['shell'] is False
    assert (item.enabled, item.loaded) == (False, False)


def test_admin_runner_defaults_to_runner(tree):
    fake = FakeLaunchd()
    fake.fail = {'enable': (1, 'Enable failed: 1: Operation not permitted')}
    path = write_plist(tree['system'], '1.plist', Label='org.a', Program=tree['tool'])
    seen = []

    def runner(argv, **kwargs):
        if argv[0] == '/usr/bin/osascript':
            seen.append(argv)
            return done(argv, 1, '', 'execution error: User canceled. (-128)')
        return fake(argv, **kwargs)

    with pytest.raises(PermissionError, match='The change was cancelled.'):
        make(tree, fake, runner=runner).set(item_id(path), True, TOKEN)
    assert len(seen) == 1


def test_admin_other_failure_raises_runtime_error(tree):
    fake = FakeLaunchd()
    fake.fail = {'disable': (1, 'Operation not permitted')}
    path = write_plist(tree['system'], '1.plist', Label='org.a', Program=tree['tool'])
    service = make(tree, fake, admin_runner=lambda argv, **kwargs: done(argv, 1, '', 'execution error: boom (1)'))
    with pytest.raises(RuntimeError, match='macOS did not allow this change.'):
        service.set(item_id(path), False, TOKEN)
    raising = make(tree, fake, admin_runner=lambda argv, **kwargs: (_ for _ in ()).throw(OSError('gone')))
    with pytest.raises(RuntimeError):
        raising.set(item_id(path), False, TOKEN)


def test_admin_partial_failure_ok_when_switch_took_effect(tree):
    fake = FakeLaunchd()
    fake.fail = {'disable': (1, 'Operation not permitted')}
    path = write_plist(tree['system'], '1.plist', Label='org.a', Program=tree['tool'])

    def admin_runner(argv, **kwargs):
        fake.disabled['org.a'] = True  # the disable worked, the bootout of an unloaded item did not
        return done(argv, 1, '', 'Boot-out failed: 3: No such process')

    item = make(tree, fake, admin_runner=admin_runner).set(item_id(path), False, TOKEN)
    assert item.enabled is False


# Injection

HOSTILE = ["it's", 'say "hi"', 'back\\slash', '$HOME', '`id`', 'a; rm -rf /tmp/x', "$(touch /tmp/pwned)", 'tab\there', "'", '\\\'"']


def test_admin_script_quoting_round_trips_through_sh(tmp_path):
    marker = tmp_path / 'pwned'
    values = HOSTILE + [f'; touch {marker}', f"'; touch {marker}; '"]
    script = admin_script([['/usr/bin/printf', '%s\n', *values], ['/usr/bin/printf', '%s\n', 'second']])
    result = subprocess.run(['/bin/sh', '-c', script], capture_output=True, text=True, check=True,
                            env={'PATH': '/usr/bin:/bin'}, timeout=10)
    assert result.stdout.split('\n')[:-1] == values + ['second']
    assert not marker.exists()


def test_admin_script_exact_escaping_and_bad_input():
    assert admin_script([["a'b", 'c d']]) == "'a'\\''b' 'c d'"
    assert admin_script([['$x'], ['`y`;']]) == "'$x' && '`y`;'"
    for bad in ([], [[]], [['ok', None]], [['nul\x00']]):
        with pytest.raises(ValueError):
            admin_script(bad)


def unquote_applescript(literal):
    assert literal.startswith('"') and literal.endswith('"')
    out, index, body = [], 0, literal[1:-1]
    while index < len(body):
        character = body[index]
        if character == '\\':
            out.append(body[index + 1])
            index += 2
            continue
        assert character != '"', 'unescaped quote ends the literal early'
        out.append(character)
        index += 1
    return ''.join(out)


def test_applescript_string_escaping():
    assert applescript_string('a"b\\c') == '"a\\"b\\\\c"'
    for value in HOSTILE + [admin_script([HOSTILE])]:
        assert unquote_applescript(applescript_string(value)) == value


def test_admin_prompt_with_hostile_plist_path_is_literal(tmp_path):
    hostile = tmp_path / 'Library' / 'LaunchAgents $(id) `x`; \\ dir'
    tree = {'user': tmp_path / 'u', 'system': hostile, 'tool': '/bin/sh', 'root': tmp_path}
    fake = FakeLaunchd()
    fake.fail = {'disable': (1, 'Operation not permitted')}
    path = write_plist(hostile, 'org.a.plist', Label='org.a', Program='/bin/sh')
    admin_calls = []

    def admin_runner(argv, **kwargs):
        admin_calls.append(argv)
        fake.disabled['org.a'] = True
        return done(argv)

    item = make(tree, fake, admin_runner=admin_runner).list().items[0]
    assert item.switchable
    make(tree, fake, admin_runner=admin_runner).set(item.id, False, TOKEN)
    script = unquote_applescript(admin_calls[0][2][len('do shell script '):-len(' with administrator privileges')])
    printed = script.replace("'/bin/launchctl'", "'/usr/bin/printf' '%s\\n'")
    result = subprocess.run(['/bin/sh', '-c', printed], capture_output=True, text=True, check=True, timeout=10)
    assert result.stdout.split('\n')[:-1] == ['disable', 'gui/501/org.a', 'bootout', 'gui/501', os.path.realpath(path)]


def test_plist_path_with_quote_is_not_switchable(tmp_path):
    folder = tmp_path / "Agents 'q'"
    tree = {'user': folder, 'system': tmp_path / 'none', 'tool': '/bin/sh', 'root': tmp_path}
    write_plist(folder, 'org.a.plist', Label='org.a', Program='/bin/sh')
    item = make(tree, FakeLaunchd()).list().items[0]
    assert item.switchable is False


def test_one_label_in_two_plists_is_not_switchable_and_unique_labels_are(tree):
    fake = FakeLaunchd()
    user = write_plist(tree['user'], 'org.twice.plist', Label='org.twice', Program=tree['tool'])
    write_plist(tree['system'], 'org.twice.plist', Label='org.twice', Program=tree['tool'])
    write_plist(tree['user'], 'org.once.plist', Label='org.once', Program=tree['tool'])
    service = make(tree, fake)
    items = service.list().items
    assert sorted((item.label, item.scope, item.switchable) for item in items) == [
        ('org.once', 'user', True), ('org.twice', 'all', False), ('org.twice', 'user', False)]
    with pytest.raises(ValueError):
        service.set(item_id(user), False, TOKEN)
    assert set(fake.verbs()) == {'print-disabled', 'list'}


def test_an_over_long_app_name_falls_back_to_the_label(tree):
    fake = FakeLaunchd()
    stale = tree['root'] / 'gone' / ('N' * 513 + '.app') / 'Contents' / 'MacOS' / 'x'
    write_plist(tree['user'], 'org.long.plist', Label='org.long', Program=str(stale))
    write_plist(tree['user'], 'org.gone.plist', Label='org.gone', Program=str(tree['root'] / 'gone' / 'Gone.app' / 'x'))
    items = {item.label: item for item in make(tree, fake).list().items}
    assert items['org.long'].name == 'org.long' and items['org.long'].broken
    assert items['org.gone'].name == 'Gone' and items['org.gone'].broken

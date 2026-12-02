#!/usr/bin/env python3
"""Install the signed stable Agent from its private repository, without API tokens."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
import tempfile
import urllib.request

REPOSITORY = 'git@github.com:aske312/agent-relay.git'
REFERENCE = 'refs/notes/agent-updates-stable'
KEY_ROOT = Path('/etc/vps-control')
LIBRARY = Path('/usr/local/lib/vps-control-relay-agent')
FILES = {'agent.py', 'addresses.py', 'credentials.py', 'manifest.json', 'install.sh', 'uninstall.sh', 'update.py'}
PUBLIC_KEY = b'''-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAlR/19SHEhS8oCLvdw8lc6NAKt5rRCwALLbOR5RixSBI=
-----END PUBLIC KEY-----
'''


def private_file(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('Файл доступа Agent должен принадлежать root и иметь права 0600')


def prepare():
    KEY_ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    key = KEY_ROOT/'agent-release-key'
    if not os.path.lexists(key):
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C',
                        'light-agent-read-only', '-f', str(key)], check=True)
    private_file(key)
    with urllib.request.urlopen('https://api.github.com/meta', timeout=20) as response:
        keys = [key for key in json.load(response)['ssh_keys'] if key.startswith('ssh-ed25519 ')]
    if len(keys) != 1:
        raise ValueError('Не удалось подтвердить SSH host key GitHub')
    with tempfile.NamedTemporaryFile(mode='w', dir=KEY_ROOT, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write('github.com '+keys[0]+'\n')
    try:
        temporary.chmod(0o600)
        os.replace(temporary, KEY_ROOT/'agent-release-known-hosts')
    finally:
        temporary.unlink(missing_ok=True)
    print('Добавьте этот публичный ключ в Deploy keys aske312/agent-relay (Allow write access выключено):')
    public = key.with_suffix('.pub')
    if not stat.S_ISREG(public.lstat().st_mode):
        raise ValueError('Некорректный публичный ключ Agent')
    value = public.read_text(encoding='ascii').strip()
    if not value.startswith('ssh-ed25519 '):
        raise ValueError('Некорректный публичный ключ Agent')
    print(value)


def git(repository, *arguments):
    return subprocess.run(['git', '-C', str(repository), *arguments], check=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90).stdout


def git_file(repository, revision, path, limit=1024*1024):
    target = revision+':'+path
    size = int(git(repository, 'cat-file', '-s', target))
    if not 0 < size <= limit:
        raise ValueError('Файл выпуска Agent превышает допустимый размер')
    return git(repository, 'show', target)


def signed_metadata(envelope):
    if (not isinstance(envelope, dict) or set(envelope) != {'metadata', 'signature'}
            or any(not isinstance(value, str) for value in envelope.values())):
        raise ValueError('Некорректные подписанные метаданные Agent')
    raw = base64.b64decode(envelope['metadata'], validate=True)
    signature = base64.b64decode(envelope['signature'], validate=True)
    if not 0 < len(raw) <= 4096 or len(signature) != 64:
        raise ValueError('Некорректная подпись Agent')
    with tempfile.TemporaryDirectory(prefix='agent-signature-') as name:
        folder = Path(name)
        for filename, body in [('key.pem', PUBLIC_KEY), ('metadata', raw), ('signature', signature)]:
            (folder/filename).write_bytes(body)
        subprocess.run(['openssl', 'pkeyutl', '-verify', '-pubin', '-rawin',
                        '-inkey', str(folder/'key.pem'), '-in', str(folder/'metadata'),
                        '-sigfile', str(folder/'signature')], check=True, timeout=10,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    value = json.loads(raw)
    patterns = {'version':r'\d{1,6}\.\d{1,6}\.\d{1,6}', 'commit':r'[0-9a-f]{40}',
                'tree':r'[0-9a-f]{40}', 'digest':r'sha256:[0-9a-f]{64}'}
    if not isinstance(value, dict) or any(not isinstance(value.get(key), str) or not re.fullmatch(pattern, value[key])
                                         for key, pattern in patterns.items()):
        raise ValueError('Некорректная идентичность выпуска Agent')
    if value.get('channel') != 'production' or value.get('release_version') != 'v'+value['version']:
        raise ValueError('Разрешён только стабильный выпуск Agent')
    if value.get('delivery_format') not in (None, 'delta-v1'):
        raise ValueError('Неизвестный формат доставки Agent')
    if value.get('delivery_format') == 'delta-v1' and (not isinstance(value.get('canonical_digest'), str)
            or not re.fullmatch(r'sha256:[0-9a-f]{64}', value['canonical_digest'])):
        raise ValueError('Не подтверждён полный пакет Agent')
    return value


def release_files(repository, value):
    commit = value['commit']
    if git(repository, 'rev-parse', commit+'^{tree}').decode().strip() != value['tree']:
        raise ValueError('Дерево Agent не соответствует подписанному выпуску')
    files = {name:git_file(repository, commit, 'protocol-images/relay-agent/'+name) for name in FILES}
    manifest = json.loads(files['manifest.json'])
    if (not isinstance(manifest, dict) or manifest.get('id') != 'relay-agent' or manifest.get('version') != value['version']
            or manifest.get('source_branch') not in ('agent', 'test-agent')):
        raise ValueError('Манифест Agent не соответствует выпуску')
    manifest.update(source_branch='agent', release_version=value['release_version'],
                    build_commit=commit, application_tree=value['tree'])
    files['manifest.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2)+'\n').encode()
    # Read full sources from the signed immutable tree, not the delta archive.
    # Recompressing a canonical tarball is not reproducible across zlib versions.
    return files


def reject_downgrade(value, library=LIBRARY):
    manifest = library/'manifest.json'
    if manifest.exists():
        metadata = json.loads(manifest.read_text(encoding='utf-8'))
        version = metadata.get('version', '') if isinstance(metadata, dict) else ''
        if not isinstance(version, str) or not re.fullmatch(r'\d{1,6}\.\d{1,6}\.\d{1,6}', version):
            raise ValueError('Не удалось проверить установленную версию Agent')
        if tuple(map(int, version.split('.'))) > tuple(map(int, value['version'].split('.'))):
            raise ValueError('Понижение версии Agent запрещено')


def stage(repository, destination, value, library=LIBRARY):
    reject_downgrade(value, library)
    files = release_files(repository, value)
    # The standalone wrapper is covered by the signed Git tree.
    wrapper = git_file(repository, value['commit'], 'scripts/install-agent.sh', 64*1024)
    source = destination/'protocol-images'/'relay-agent'
    source.mkdir(parents=True)
    for name, body in files.items():
        path = source/name
        path.write_bytes(body)
        path.chmod(0o755 if name.endswith('.sh') else 0o644)
    scripts = destination/'scripts'
    scripts.mkdir()
    (scripts/'install-agent.sh').write_bytes(wrapper)
    return source


def fetch(destination):
    key, known = KEY_ROOT/'agent-release-key', KEY_ROOT/'agent-release-known-hosts'
    if not key.exists() or not known.exists():
        raise ValueError('Настройте приватный источник Agent: python3 /opt/vps-control/scripts/agent-release-source.py prepare; '
                         'добавьте выведенный ключ в Deploy keys aske312/agent-relay без права записи')
    private_file(key)
    private_file(known)
    repository = destination/'repository.git'
    subprocess.run(['git', 'init', '--bare', str(repository)], check=True, capture_output=True)
    ssh = shlex.join(['ssh', '-F', '/dev/null', '-i', str(key), '-o', 'IdentityAgent=none',
                      '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
                      '-o', 'UserKnownHostsFile='+str(known)])
    git(repository, '-c', 'core.sshCommand='+ssh, 'fetch', '--depth=1', '--no-tags', REPOSITORY, REFERENCE+':'+REFERENCE)
    value = signed_metadata(json.loads(git_file(repository, REFERENCE, 'metadata.json', 16384)))
    git(repository, '-c', 'core.sshCommand='+ssh, 'fetch', '--depth=1', '--no-tags', REPOSITORY, value['commit'])
    git(repository, 'fsck', '--full', '--no-dangling')
    return stage(repository, destination/'verified', value), value


def install(source, action, arguments):
    target = source/'install.sh' if action == 'install' else source.parents[1]/'scripts'/'install-agent.sh'
    subprocess.run(['bash', str(target), *arguments], check=True,
                   env={**os.environ, 'RELAY_UPDATE_LOCKED':'1', 'VPS_CONTROL_BRANCH':'agent'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('prepare', 'install', 'standalone'))
    arguments, extra = parser.parse_known_args()
    if sys.version_info < (3, 11):
        raise ValueError('Relay Agent требует Python 3.11 или новее')
    if os.geteuid() != 0:
        raise ValueError('Команду необходимо запустить от root')
    if arguments.action == 'prepare':
        if extra:
            parser.error('Неизвестные параметры подготовки источника')
        prepare()
        return
    if arguments.action == 'install' and extra:
        parser.error('Параметры --public-ip/--api-port доступны в standalone режиме')
    import fcntl
    with open('/run/lock/vps-control-relay-update.lock', 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError('Relay Agent уже обновляется') from None
        with tempfile.TemporaryDirectory(prefix='light-agent-') as name:
            source, value = fetch(Path(name))
            print('Проверен Relay Agent '+value['version'], flush=True)
            install(source, arguments.action, extra)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        # Never echo credential-bearing command output or environment values.
        message = str(error) if isinstance(error, ValueError) else 'Не удалось получить или установить проверенный Agent из приватного репозитория'
        print(message, file=sys.stderr)
        sys.exit(1)

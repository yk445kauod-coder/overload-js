#!/usr/bin/env python3
"""Runs overload against clean, locally started copies of open-source projects.

Every target gets its own directory, its own port and its own process group,
which is killed afterwards. Nothing is sent to a host this machine does not run.
"""
import json, os, shutil, signal, subprocess, sys, time, urllib.request

OVERLOAD = os.environ.get('OVERLOAD_CLI', '/tmp/ol2/src/cli/index.js')
ROOT = '/tmp/lab/targets'
RESULTS = '/tmp/lab/results'

TARGETS = [
    {
        'name': 'express-hello',
        'repo': 'https://github.com/expressjs/express.git',
        'setup': ['npm install --no-audit --no-fund'],
        'start': 'node examples/hello-world/index.js',
        'port': 3000,
        'health': '/',
        'about': 'Express reference example, unmodified',
        'steps': [{'name': 'hello', 'url': '/', 'expect': {'statuses': [200], 'contains': 'Hello World'}}],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'fastify-simple',
        'repo': 'https://github.com/fastify/fastify.git',
        'setup': ['npm install --no-audit --no-fund'],
        'start': 'node examples/simple.js',
        'port': 3000,
        'health': '/',
        'about': 'Fastify examples/simple.js, unmodified',
        'steps': [{'name': 'root', 'url': '/', 'expect': {'statuses': [200]}}],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'json-server',
        'repo': 'https://github.com/typicode/json-server.git',
        'setup': ['npm install --no-audit --no-fund', 'npm run build'],
        'start': 'node lib/bin.js db.json --port 9103',
        'port': 9103,
        'health': '/products',
        'about': 'json-server with a three-row database',
        'steps': [
            {'name': 'list', 'url': '/products', 'expect': {'statuses': [200]}, 'capture': {'first': '0.id'}},
            {'name': 'one', 'url': '/products/{{first}}', 'expect': {'statuses': [200]}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
        'files': {'db.json': '{"products":[{"id":1,"name":"laptop"},{"id":2,"name":"mouse"},{"id":3,"name":"keyboard"}]}'},
    },
    {
        'name': 'koa-hello',
        'repo': 'https://github.com/koajs/examples.git',
        'setup': ['npm install --no-audit --no-fund'],
        'start': 'node hello-world/app.js',
        'port': 3000,
        'health': '/',
        'about': 'Koa examples/hello-world, unmodified',
        'steps': [{'name': 'hello', 'url': '/', 'expect': {'statuses': [200], 'contains': 'Hello World'}}],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'http-server',
        'repo': 'https://github.com/http-party/http-server.git',
        'setup': ['npm install --no-audit --no-fund'],
        'start': 'node bin/http-server public -p 9201 -a 127.0.0.1 -c-1 --silent',
        'port': 9201,
        'health': '/',
        'about': 'http-server serving its own public/ directory',
        'steps': [
            {'name': 'root', 'url': '/', 'expect': {'statuses': [200]}},
            {'name': 'index', 'url': '/index.html', 'expect': {'statuses': [200]}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'flask-tutorial',
        'repo': 'https://github.com/pallets/flask.git',
        'setup': ['python3 -m pip install --quiet -e .'],
        'start': 'python3 -m flask --app flaskr run --port 9202 --host 127.0.0.1',
        'cwd': 'examples/tutorial',
        'port': 9202,
        'health': '/auth/login',
        'about': 'Flask official tutorial app (flaskr), unmodified',
        'steps': [
            {'name': 'index', 'url': '/', 'expect': {'statuses': [200, 302]}},
            {'name': 'login', 'url': '/auth/login', 'expect': {'statuses': [200], 'contains': 'Username'}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'fastapi-first-steps',
        'repo': 'https://github.com/tiangolo/fastapi.git',
        'setup': ['python3 -m pip install --quiet fastapi uvicorn'],
        'start': 'python3 -m uvicorn docs_src.first_steps.tutorial001:app --port 9203 --host 127.0.0.1',
        'port': 9203,
        'health': '/',
        'about': 'FastAPI docs example (first_steps/tutorial001), unmodified',
        'steps': [
            {'name': 'root', 'url': '/', 'expect': {'statuses': [200], 'contains': 'Hello World'}},
            {'name': 'openapi', 'url': '/openapi.json', 'expect': {'statuses': [200]}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'h5bp-static',
        'repo': 'https://github.com/h5bp/html5-boilerplate.git',
        'setup': [],
        'start': 'node /tmp/lab/static.js dist 9104',
        'port': 9104,
        'health': '/',
        'about': 'html5-boilerplate dist/ behind a plain node static server',
        'steps': [
            {'name': 'page', 'url': '/', 'expect': {'statuses': [200], 'contains': 'viewport'}},
            {'name': 'css', 'url': '/css/style.css', 'expect': {'statuses': [200]}},
            {'name': 'icon', 'url': '/icon.png', 'expect': {'statuses': [200]}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
    {
        'name': 'mdn-static',
        'repo': 'https://github.com/mdn/beginner-html-site.git',
        'setup': [],
        'start': 'node /tmp/lab/static.js . 9105',
        'port': 9105,
        'health': '/',
        'about': 'MDN beginner-html-site behind a plain node static server',
        'steps': [
            {'name': 'page', 'url': '/', 'expect': {'statuses': [200], 'contains': 'Firefox'}},
            {'name': 'image', 'url': '/images/firefox-icon.png', 'expect': {'statuses': [200]}},
        ],
        'thresholds': {'p95': 250, 'errorRate': 2},
    },
]

STAGES = [
    {'duration': '3s', 'target': 100},
    {'duration': '4s', 'target': 500},
    {'duration': '3s', 'target': 1000},
]

def sh(cmd, cwd, timeout=900):
    return subprocess.run(cmd, cwd=cwd, shell=True, capture_output=True, text=True, timeout=timeout)

def wait_for(port, path, seconds=90):
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}{path}', timeout=2) as res:
                if res.status < 500:
                    return True
        except Exception:
            time.sleep(1)
    return False

def run_target(t):
    work = os.path.join(ROOT, t['name'])
    if os.path.exists(work):
        shutil.rmtree(work)
    os.makedirs(work, exist_ok=True)
    print(f"\n=== {t['name']}: {t['about']}")
    clone = sh(f"git clone --depth 1 {t['repo']} .", work)
    if clone.returncode != 0:
        return {'name': t['name'], 'error': 'clone failed', 'log': clone.stderr[-300:]}
    for cmd in t.get('setup', []):
        res = sh(cmd, work)
        if res.returncode != 0:
            return {'name': t['name'], 'error': f'setup failed: {cmd}', 'log': res.stderr[-300:]}
    for name, content in t.get('files', {}).items():
        with open(os.path.join(work, name), 'w') as handle:
            handle.write(content)

    log = open(f'/tmp/lab/results-{t["name"]}.log', 'w')
    run_cwd = os.path.join(work, t['cwd']) if t.get('cwd') else work
    proc = subprocess.Popen(t['start'], cwd=run_cwd, shell=True, stdout=log, stderr=log, start_new_session=True)
    try:
        if not wait_for(t['port'], t['health']):
            return {'name': t['name'], 'error': 'target did not start', 'log': open(f'/tmp/lab/results-{t["name"]}.log').read()[-400:]}
        base = f'http://127.0.0.1:{t["port"]}'
        scenario = {
            'name': t['name'],
            'config': {'baseUrl': base, 'timeoutMs': 5000},
            'stages': STAGES,
            'thresholds': t['thresholds'],
            'steps': t['steps'],
        }
        path = f'/tmp/lab/results-{t["name"]}.yaml'
        with open(path, 'w') as handle:
            json.dump(scenario, handle)  # JSON is valid YAML
        run = sh(f'node {OVERLOAD} run {path} --workers 2 --json /tmp/lab/results-{t["name"]}.json', work)
        scan = sh(f'node {OVERLOAD} scan {base}/ --authorized --max-requests 30 --delay 10ms --json /tmp/lab/results-{t["name"]}-scan.json', work)
        try:
            summary = json.load(open(f'/tmp/lab/results-{t["name"]}.json'))
        except Exception:
            return {'name': t['name'], 'error': 'no report', 'log': (run.stderr or '')[-400:]}
        try:
            scan_report = json.load(open(f'/tmp/lab/results-{t["name"]}-scan.json'))
        except Exception:
            scan_report = {'findings': [], 'summary': {}}
        return {
            'name': t['name'],
            'about': t['about'],
            'repo': t['repo'],
            'requests': summary['totalRequests'],
            'rps': summary['rps'],
            'p95': summary['latency']['p95'],
            'p99': summary['latency']['p99'],
            'errorRate': summary['errorRate'],
            'slo': summary['slo']['pass'],
            'survival': summary['survival']['verdict'],
            'sustained': summary['survival']['sustainableRps'],
            'findings': scan_report.get('summary', {}).get('total', 0),
            'critical': scan_report.get('summary', {}).get('critical', 0),
            'high': scan_report.get('summary', {}).get('high', 0),
            'scanScore': scan_report.get('summary', {}).get('score'),
        }
    finally:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            time.sleep(1)
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            pass
        log.close()

def main():
    os.makedirs(ROOT, exist_ok=True)
    os.makedirs(RESULTS, exist_ok=True)
    only = sys.argv[1:]
    out = []
    for t in TARGETS:
        if only and t['name'] not in only:
            continue
        try:
            out.append(run_target(t))
        except Exception as err:
            out.append({'name': t['name'], 'error': str(err)[:300]})
    with open(os.path.join(RESULTS, 'lab.json'), 'w') as handle:
        json.dump(out, handle, indent=2)
    print('\n== summary')
    for row in out:
        if 'error' in row:
            print(f"  {row['name']:<16} ERROR {row['error']}")
        else:
            print(f"  {row['name']:<16} {row['rps']:>9.0f} req/s  p95 {row['p95']:>7.1f} ms  err {row['errorRate']:>5.2f}%  slo={'pass' if row['slo'] else 'fail'}  {row['survival']:<16} scan {row['findings']} findings")

if __name__ == '__main__':
    main()

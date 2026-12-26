import urllib.request, http.cookiejar, re, urllib.parse, urllib.error
base = "http://127.0.0.1:5000"
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
html = op.open(base + "/login", timeout=10).read().decode()
tok = re.search(r'name="csrf_token" value="([^"]*)"', html).group(1)
print("csrf:", tok[:16], "...")
def post(u, p):
    body = urllib.parse.urlencode({"csrf_token": tok, "username": u, "password": p}).encode()
    try:
        r = op.open(urllib.request.Request(base + "/login", body, {"Accept": "application/json"}), timeout=10)
        return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
print("wrong:", post("Admin1", "wrongpass"))
print("right:", post("Admin1", "Librarian2025!"))

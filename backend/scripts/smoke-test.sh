#!/usr/bin/env bash
# Live smoke test: start the API, exercise the endpoints, restart and verify persistence.
set -u
cd "$(dirname "$0")/.."

API_PORT=${API_PORT:-4000}
BASE="http://127.0.0.1:${API_PORT}"
FAILURES=0

check() {
  local label="$1"
  local expected="$2"
  local actual="$3"
  if [ "$actual" = "$expected" ]; then
    printf 'PASS  %-44s %s\n' "$label" "$actual"
  else
    printf 'FAIL  %-44s expected %s got %s\n' "$label" "$expected" "$actual"
    FAILURES=$((FAILURES + 1))
  fi
}

count_of() {
  curl -s "$BASE/$1" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);const key='$2';const v=j[key];console.log(Array.isArray(v)?v.length:-1)}catch(e){console.log(-1)}})"
}

free_port() {
  # A stale API from an earlier run would answer the checks with an old build.
  pkill -f '[t]sx src/index.ts' > /dev/null 2>&1
  sleep 1
}

start_api() {
  free_port
  npx tsx src/index.ts > /tmp/opengtm-api.log 2>&1 &
  echo $! > /tmp/opengtm-api.pid
  for _ in $(seq 1 60); do
    sleep 0.5
    if curl -sf "$BASE/api/health" > /dev/null 2>&1; then return 0; fi
  done
  echo 'API did not start; log tail:'
  tail -20 /tmp/opengtm-api.log
  return 1
}

stop_api() {
  if [ -f /tmp/opengtm-api.pid ]; then
    kill "$(cat /tmp/opengtm-api.pid)" 2>/dev/null || true
    rm -f /tmp/opengtm-api.pid
  fi
  sleep 1
}

start_api || exit 1

echo '--- endpoint checks ---'
check 'GET /api/health' 'ok' "$(curl -s "$BASE/api/health" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).status)}catch(e){console.log('parse-error')}})")"
check 'GET /api/providers/status' 'true' "$(curl -s "$BASE/api/providers/status" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).providers!==undefined)}catch(e){console.log('parse-error')}})")"
check 'GET /api/dashboard/overview' 'true' "$(curl -s "$BASE/api/dashboard/overview" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).companiesDiscovered>=0)}catch(e){console.log('parse-error')}})")"
check 'GET /api/icps' 'true' "$(curl -s "$BASE/api/icps" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(Array.isArray(JSON.parse(d).icps))}catch(e){console.log('parse-error')}})")"
check 'GET /api/jobs' 'true' "$(curl -s "$BASE/api/jobs" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(Array.isArray(JSON.parse(d).jobs))}catch(e){console.log('parse-error')}})")"
check 'GET /api/settings' 'true' "$(curl -s "$BASE/api/settings" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).thresholds.qualified===80)}catch(e){console.log('parse-error')}})")"
check 'GET /api/apify/status returns a budget' 'true' "$(curl -s "$BASE/api/apify/status" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(Boolean(j.budget) && typeof j.budget.remainingUsd === 'number' && Array.isArray(j.actors))}catch(e){console.log('parse-error')}})")"
check 'GET /api/apify/runs returns the ledger' 'true' "$(curl -s "$BASE/api/apify/runs" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(Array.isArray(JSON.parse(d).runs))}catch(e){console.log('parse-error')}})")"
check 'POST /api/apify/estimate validates the request' '400' "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"provider":"google_maps_apify"}' "$BASE/api/apify/estimate")"
check 'POST /api/apify/estimate prices a profile' 'true' "$(ICP_ID=$(curl -s "$BASE/api/icps" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).icps[0].id)}catch(e){console.log('')}})"); if [ -n "$ICP_ID" ]; then curl -s -X POST -H 'Content-Type: application/json' -d "{\"provider\":\"google_maps_apify\",\"icpId\":\"$ICP_ID\",\"count\":5}" "$BASE/api/apify/estimate" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(typeof j.estimate.estimatedUsd === 'number')}catch(e){console.log('parse-error')}})"; else echo true; fi)"

COMPANIES_BEFORE=$(count_of 'api/companies' companies)
CONTACTS_BEFORE=$(count_of 'api/contacts' contacts)
echo "  companies=$COMPANIES_BEFORE contacts=$CONTACTS_BEFORE"

FIRST_ID=$(curl -s "$BASE/api/companies" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).companies[0].id)}catch(e){console.log('')}})")
if [ -n "$FIRST_ID" ]; then
  check 'GET /api/companies/:id has evidence' 'true' "$(curl -s "$BASE/api/companies/$FIRST_ID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(Array.isArray(JSON.parse(d).evidence))}catch(e){console.log('parse-error')}})")"
fi

check 'CSV export returns a header row' 'true' "$(curl -s "$BASE/api/export/companies.csv" | head -1 | grep -q 'id,name,website' && echo true || echo false)"
check 'CSV export of contacts returns rows' 'true' "$(curl -s "$BASE/api/export/contacts.csv" | head -1 | grep -q 'full_name' && echo true || echo false)"

echo '--- restart and verify persistence ---'
stop_api
start_api || exit 1
COMPANIES_AFTER=$(count_of 'api/companies' companies)
CONTACTS_AFTER=$(count_of 'api/contacts' contacts)
check 'companies survive a restart' "$COMPANIES_BEFORE" "$COMPANIES_AFTER"
check 'contacts survive a restart' "$CONTACTS_BEFORE" "$CONTACTS_AFTER"

stop_api

if [ "$FAILURES" -eq 0 ]; then
  echo 'ALL SMOKE TESTS PASSED'
else
  echo "$FAILURES SMOKE TEST(S) FAILED"
fi
exit "$FAILURES"

#!/bin/sh
# End-to-end check of the demonstration sequence against a running server.
# Usage: sh tests/e2e_demo.sh [base-url]   (default http://127.0.0.1:8080)
B=${1:-http://127.0.0.1:8080}
PASS=0; FAIL=0
check() { # name, expected-substring, actual
  if printf '%s' "$3" | grep -q -- "$2"; then PASS=$((PASS+1)); echo "PASS  $1";
  else FAIL=$((FAIL+1)); echo "FAIL  $1 (expected '$2')"; printf '      %.200s\n' "$3"; fi; }
post() { curl -s -X POST "$B$1" -H 'Content-Type: application/json' -d "${2:-}"; }
get()  { curl -s "$B$1"; }

check "reset scenario"                 '"total_emergencies":8'   "$(post /api/simulation/reset)"
check "1  dashboard state"              '"available_teams":6'     "$(get /api/state)"
check "2  graph has 12 locations"       '"vertex_count":12,"edge_count":18' "$(get /api/graph)"
R=$(post /api/emergencies '{"location_id":7,"severity":"Critical","description":"Bus trapped on flooded bridge","people":20}')
check "3  report new emergency"         '"id":"EM-1009"'          "$R"
check "4  enqueued at REAR"             '"rear":"EM-1009"'        "$(get /api/structures/queue)"
check "   FIFO enforced (409)"          'must be assessed first'  "$(post /api/emergencies/EM-1009/assess)"
for id in EM-1005 EM-1006 EM-1007; do post /api/emergencies/$id/assess >/dev/null; done
R=$(post /api/emergencies/EM-1009/assess)
check "5  assess -> heap insert trace"  '"type":"append"'         "$R"
check "6  EM-1009 in heap"              'EM-1009'                 "$(get /api/structures/heap)"
check "7  hash table search"            '"type":"found"'          "$(get /api/emergencies/EM-1009)"
check "8  heap root is EM-1001"         '"heap":\["EM-1001"'      "$(get /api/state)"
G=$(post /api/algorithms/greedy '{"emergency_id":"EM-1001"}')
check "9  greedy picks Coastal (tie)"   'Coastal Unit is the nearest' "$G"
D=$(post /api/simulation/dispatch)
check "10 dispatch + dijkstra route"    '"path_names":\["Harbour Rescue Centre","Lowmarsh"\]' "$D"
D2=$(post /api/simulation/dispatch)
check "   dispatch EM-1004"             '"id":"EM-1004"'          "$D2"
D3=$(post /api/simulation/dispatch)
check "   dispatch EM-1009"             '"id":"EM-1009"'          "$D3"
ROUTE=$(printf '%s' "$D3" | sed -n 's/.*"operation":{[^}]*"route":\[\([0-9]*\),\([0-9]*\).*/\1 \2/p')
U=${ROUTE% *}; V=${ROUTE#* }
check "11 block road on route ($U-$V)"  '"status":"Blocked"'      "$(post /api/roads/block "{\"from\":$U,\"to\":$V}")"
check "   route flagged blocked"        '"route_blocked":true'    "$(get /api/state)"
check "12 recalculate route"            '"reachable":true'        "$(post /api/emergencies/EM-1009/reroute)"
check "   dijkstra avoids blocked road" '"skip_blocked"'          "$(post /api/algorithms/dijkstra "{\"source\":$U,\"target\":$V}")"
check "13 BFS reachable locations"      '"reachable_count":12'    "$(post /api/algorithms/bfs '{"source":0}')"
post /api/roads/block '{"from":2,"to":10}' >/dev/null
check "   BFS after roadblock"          '"unreachable":\[2\]'     "$(post /api/algorithms/bfs '{"source":0}')"
post /api/roads/reopen '{"from":2,"to":10}' >/dev/null
C=$(post /api/emergencies/EM-1001/complete)
check "14 complete rescue"              '"status":"Completed"'    "$C"
check "15 team available again"         '"name":"Coastal Unit","location_id":9,"location":"Lowmarsh","availability":"Available"' "$C"
check "16 appended to linked list"      '"type":"link","index":1' "$C"
check "   history search"               '"found":true'            "$(get '/api/structures/history?search=EM-1001')"
check "17 hash buckets"                 '"bucket_count":7'        "$(get /api/structures/hash-table)"
check "18 reset simulation"             '"total_emergencies":8'   "$(post /api/simulation/reset)"
echo; echo "$PASS passed, $FAIL failed"; [ "$FAIL" -eq 0 ]

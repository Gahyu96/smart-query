const SQ = '\\u0027'
const FJ = String.raw`def fj($a): reduce $a[] as $s ("$"; if ($s | type) == "number" then . + "[\($s)]" elif ($s | test("^[A-Za-z_][A-Za-z0-9_]*$")) then . + ".\($s)" else . + "[\($s | tojson)]" end);`
const JL = String.raw`
${FJ}
def pj($p):
  (if $p == "$" or $p == "" then "" elif ($p | startswith("$")) then $p[1:] elif ($p | startswith(".") or startswith("[")) then $p else "." + $p end) as $s
  | {r: $s, s: [], ok: 1}
  | until(.ok == 0 or .r == "";
      if (.r | startswith(".")) then
        (first(.r | capture("^\\.(?<k>[^.\\[\\]]+)(?<r>.*)$"), null)) as $m
        | if $m then {r: $m.r, s: (.s + [$m.k]), ok: 1} else {ok: 0} end
      elif (.r | startswith("[")) then
        (first(.r | capture("^\\[(?<i>[0-9]+)\\](?<r>.*)$"), null)) as $m
        | if $m then {r: $m.r, s: (.s + [($m.i | tonumber)]), ok: 1}
          else
            (first(.r | capture("^\\[(?<q>\"([^\"\\\\]|\\\\.)*\")\\](?<r>.*)$"), null)) as $m
            | if $m then (try ($m.q | fromjson) catch null) as $k | if ($k | type) == "string" then {r: $m.r, s: (.s + [$k]), ok: 1} else {ok: 0} end
              else
                (first(.r | capture("^\\[${SQ}(?<s>([^${SQ}\\\\]|\\\\.)*)${SQ}\\](?<r>.*)$"), null)) as $m
                | if $m then {r: $m.r, s: (.s + [($m.s | gsub("\\\\${SQ}"; "${SQ}") | gsub("\\\\\\\\"; "\\"))]), ok: 1} else {ok: 0} end
              end
          end
      else {ok: 0} end)
  | if .ok == 1 then .s else null end;
def wj($a):
  reduce $a[] as $k ({ok: 1, v: .};
    if .ok == 0 then .
    elif ($k | type) == "number" then if (.v | type) == "array" and $k >= 0 and $k < (.v | length) then {ok: 1, v: .v[$k]} else {ok: 0} end
    elif ($k | type) == "string" then if (.v | type) == "object" and (.v | has($k)) then {ok: 1, v: .v[$k]} else {ok: 0} end
    else {ok: 0} end);
`.trim()

export default {
  id: "jsonl",
  shell: String.raw`
_agy_jsonl_jq() { MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' LC_ALL=C jq "$@" | tr -d '\r'; }
_agy_jsonl_lines() { LC_ALL=C awk -v s="$2" -v e="$3" 'NR>e{exit} NR>=s{print}' < "$1"; }
_agy_jsonl_pi() { case "$1" in ''|*[!0-9]*) return 1;; esac; [ "$1" -gt 0 ] 2>/dev/null; }
_agy_jsonl_lp() {
  local p="$1" n="$2" j="$3" m="$4"
  local -a f=(-R -s)
  if [ "$m" = outline ]; then f+=(-r); fi
  _agy_jsonl_lines "$p" "$n" "$n" | _agy_jsonl_jq "\${f[@]}" --arg n "$n" --arg j "$j" --arg m "$m" '
${JL}
(sub("[\r\n]+$"; "")) as $x
| if $x == "" then empty else
    (try ({ok: 1, v: ($x | fromjson)}) catch {ok: 0}) as $p | (pj($j)) as $a
    | if $p.ok == 1 and $a != null then
        ($p.v | wj($a)) as $w
        | if $w.ok == 0 then empty
          elif $m == "read" then $w.v
          else ($w.v | type) as $t
          | if $t == "object" or $t == "array" then
              $w.v | to_entries[]
              | "\($n):\(fj($a + [.key]))\t\(.value | tojson | utf8bytelength)\t\(if $t == "array" then "[\(.key)]" else (.key | gsub("[\t\r\n]"; " ")) end)"
            else empty end
          end
      else empty end
  end'
}
agy_jsonl_detect() {
  case "$2" in
    jsonl) ;;
    text|'')
      case "$3" in
        application/x-ndjson|application/jsonl) ;;
        *) case "$1" in *.[jJ][sS][oO][nN][lL]|*.[nN][dD][jJ][sS][oO][nN]) ;; *) return 1;; esac;;
      esac;;
    *) return 1;;
  esac
  printf 'jsonl\tjsonpath\tjq\n'
}
agy_jsonl_outline() {
  local p="$1" a="\${2-}" n j='$'
  if [ -z "$a" ]; then LC_ALL=C awk '{printf "%d\t%d\n", NR, length($0)}' < "$p"; return 0; fi
  case "$a" in *:*) n="\${a%%:*}"; j="\${a#*:}";; *) n="$a";; esac
  _agy_jsonl_pi "$n" && [ -n "$j" ] || return 0
  _agy_jsonl_lp "$p" "$n" "$j" outline
}
agy_jsonl_search() {
  local p="$1" q="\${2-}" re=0 ic=0 cx=0 mx=-1
  if [ "\${3-}" = 1 ]; then re=1; fi
  if [ "\${4-}" = 1 ]; then ic=1; fi
  case "\${5-}" in ''|*[!0-9]*) cx=0;; *) cx="$5";; esac
  case "\${6-}" in '') mx=-1;; *[!0-9]*) mx=20;; *) mx="$6";; esac
  if [ "$mx" -eq 0 ] 2>/dev/null; then return 0; fi
  _agy_jsonl_jq -R -r -n --arg q "$q" --argjson re "$re" --argjson ic "$ic" --argjson cx "$cx" --argjson mx "$mx" '
${FJ}
def esc: gsub("(?<c>[\\\\.^$|?*+()\\[\\]{}])"; "\\\(.c)");
def ms($r; $f): if $re == 1 then (try test($r; $f) catch false) elif $ic == 1 then (try test($r; "i") catch false) else contains($q) end;
def rl($n; $l): "\($n)\t\($l | utf8bytelength)\t\($l | gsub("[\t\r]"; " "))";
(if $re == 1 then $q else ($q | esc) end) as $r | (if $ic == 1 then "i" else "" end) as $f
| foreach inputs as $raw ({n: 0, l: $mx, a: 0, b: [], e: [], d: false};
    .n += 1 | .n as $n | .e = [] | ($raw | sub("\r$"; "")) as $l
    | (if .l != 0 then
        (try ({ok: 1, v: ($l | fromjson)}) catch {ok: 0}) as $p
        | if $p.ok == 1 then
            if ($p.v | type) as $t | $t == "object" or $t == "array" then
              [$p.v | paths as $k | ($k[-1]) as $lk | ($p.v | getpath($k)) as $v
               | (($lk | type) == "string" and ($lk | ms($r; $f))) as $km
               | (($v | type) as $vt | $vt != "object" and $vt != "array" and ((if $vt == "string" then $v else ($v | tostring) end) | ms($r; $f))) as $vm
               | select($km or $vm) | ($v | tojson) as $s
               | "\($n):\(fj($k))\t\($s | utf8bytelength)\t\($s)"]
            else
              (if ($p.v | type) == "string" then $p.v else ($p.v | tostring) end) as $sv
              | if ($sv | ms($r; $f)) then ($p.v | tojson) as $s | ["\($n):$\t\($s | utf8bytelength)\t\($s)"] else [] end
            end
          else if ($l | ms($r; $f)) then [rl($n; $l)] else [] end end
      else [] end) as $h
    | if ($h | length) > 0 then
        (if .l < 0 then $h else $h[:.l] end) as $t
        | (if .l >= 0 then .l -= ($t | length) else . end)
        | .e = (.b + $t) | .b = [] | .a = $cx
      elif .a > 0 then .e = [rl($n; $l)] | .a -= 1
      elif .l != 0 and $cx > 0 then .b = ((.b + [rl($n; $l)])[-$cx:])
      else . end
    | .d = (.l == 0 and .a <= 0);
    if .d then (.e[], halt) else .e[] end)' < "$p"
}
agy_jsonl_read() {
  local p="$1" a="\${2-}" n j
  if [ -z "$a" ]; then LC_ALL=C awk '{print}' < "$p"; return 0; fi
  case "$a" in
    *:*)
      n="\${a%%:*}" j="\${a#*:}"
      _agy_jsonl_pi "$n" && [ -n "$j" ] || return 0
      case "$j" in
        *[!0-9]*) _agy_jsonl_lp "$p" "$n" "$j" read;;
        *) _agy_jsonl_pi "$j" || return 0; _agy_jsonl_lines "$p" "$n" "$j";;
      esac;;
    *) _agy_jsonl_pi "$a" || return 0; _agy_jsonl_lines "$p" "$a" "$a";;
  esac
}
`.trim().replaceAll('\\${', '${'),
}

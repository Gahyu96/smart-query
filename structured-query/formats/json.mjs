// JSON single-document adapter: JSONPath addresses backed by jq.
export default {
  id: "json",
  shell: String.raw`
agy_json_detect() {
  case "$2" in
    json) printf 'json\tjsonpath\tjq\n';;
    ""|text|source|markdown)
      case "$3" in
        application/json|text/json|application/*+json)
          printf 'json\tjsonpath\tjq\n';;
        *) return 1;;
      esac;;
    *) return 1;;
  esac
}
_agy_json_jq() {
  local file="$1" prog="$2" rc
  shift 2
  local lib='
def parse_jsonpath:
  if type != "string" or (startswith("$") | not) then
    error("invalid jsonpath: " + tostring)
  else
    . as $s | ($s | length) as $len | ([39] | implode) as $sq |
    def unesc_sq:
      gsub("\\\\(?<c>.)";
        (if .c == $sq then $sq
        elif .c == "\\" then "\\"
        elif .c == "n" then "\n"
        elif .c == "r" then "\r"
        elif .c == "t" then "\t"
        elif .c == "\"" then "\""
        else "\\" + .c end));
    def step($i; $acc):
      if $i >= $len then $acc
      else
        ($s[$i:]) as $rest |
        if ($rest | startswith(".")) then
          ($rest | capture("^\\.(?<k>[^.\\[\\]]+)") // error("invalid jsonpath: " + $s)) as $m |
          step($i + 1 + ($m.k | length); $acc + [$m.k])
        elif ($rest | startswith("[")) then
          if ($rest | test("^\\[ *[0-9]+ *\\]")) then
            ($rest | capture("^(?<all>\\[ *(?<idx>[0-9]+) *\\])")) as $m |
            step($i + ($m.all | length); $acc + [($m.idx | tonumber)])
          elif ($rest | test("^\\[ *\"(?:[^\"\\\\]|\\\\.)*\" *\\]")) then
            ($rest | capture("^(?<all>\\[ *(?<raw>\"(?:[^\"\\\\]|\\\\.)*\") *\\])")) as $m |
            step($i + ($m.all | length); $acc + [($m.raw | fromjson)])
          elif ($rest | test("^\\[ *\($sq)(?:[^\($sq)\\\\]|\\\\.)*\($sq) *\\]")) then
            ($rest | capture("^(?<all>\\[ *\($sq)(?<raw>(?:[^\($sq)\\\\]|\\\\.)*)\($sq) *\\])")) as $m |
            step($i + ($m.all | length); $acc + [($m.raw | unesc_sq)])
          else
            error("invalid jsonpath: " + $s)
          end
        else
          error("invalid jsonpath: " + $s)
        end
      end;
    step(1; [])
  end;
def format_jsonpath:
  if length == 0 then "$"
  else
    reduce .[] as $seg ("$";
      if ($seg | type) == "number" then
        . + "[" + ($seg | tostring) + "]"
      elif ($seg | test("^[A-Za-z_][A-Za-z0-9_]*$")) then
        . + "." + $seg
      else
        . + "[" + ($seg | tojson) + "]"
      end
    )
  end;
def has_path($p):
  if ($p | length) == 0 then true
  else
    ($p[0]) as $k |
    if ($k | type) == "string" then
      (type == "object") and has($k) and (.[$k] | has_path($p[1:]))
    elif ($k | type) == "number" then
      (type == "array") and ($k >= 0) and ($k < length) and (.[$k] | has_path($p[1:]))
    else false end
  end;
def value_title:
  if type == "object" then "object (" + (length | tostring) + " keys)"
  elif type == "array" then "array (" + (length | tostring) + " items)"
  else (tojson | if length > 80 then .[0:77] + "..." else . end)
  end;
'
  MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' jq "$@" "\${lib}\${prog}" < "$file" | tr -d '\r'
  rc=\${PIPESTATUS[0]}
  return "$rc"
}
agy_json_outline() {
  local file="$1" parent="$2"
  if [ -z "$parent" ]; then parent='$'; fi
  _agy_json_jq "$file" '
    ($parent | parse_jsonpath) as $p |
    if has_path($p) | not then empty
    else
      getpath($p) as $node |
      if ($node | type) == "object" then
        ($node | keys_unsorted[]) as $k |
        ($node[$k]) as $v |
        "\(($p + [$k]) | format_jsonpath)\t\($v | tojson | utf8bytelength)\t\($v | value_title)"
      elif ($node | type) == "array" then
        range(0; ($node | length)) as $i |
        ($node[$i]) as $v |
        "\(($p + [$i]) | format_jsonpath)\t\($v | tojson | utf8bytelength)\t\($v | value_title)"
      else empty end
    end
  ' -r --arg parent "$parent"
}
agy_json_search() {
  local file="$1" pat="$2" is_re="$3" ic="$4" ctx="$5" max="$6"
  local re_flag=0 ic_flag=0 max_json=null
  if [ "$is_re" = 1 ]; then re_flag=1; fi
  if [ "$ic" = 1 ]; then ic_flag=1; fi
  case "$ctx" in
    ""|-) ctx=0;;
    *[!0-9]*) printf 'error: invalid context: %s\n' "$ctx" >&2; return 1;;
    *) ctx=$((10#$ctx));;
  esac
  case "$max" in
    ""|-) max_json=null;;
    *[!0-9]*) printf 'error: invalid maxMatches: %s\n' "$max" >&2; return 1;;
    *) max_json=$((10#$max)); if [ "$max_json" -le 0 ]; then return 0; fi;;
  esac
  _agy_json_jq "$file" '
    def doc_entries($prefix):
      [$prefix, .],
      if type == "object" then
        (keys_unsorted[] as $k | .[$k] | doc_entries($prefix + [$k]))
      elif type == "array" then
        (range(0; length) as $i | .[$i] | doc_entries($prefix + [$i]))
      else empty end;
    ($pat | gsub("(?<c>[\\\\^$.|?*+()\\[\\]{}])"; "\\\(.c)")) as $esc |
    def str_matches:
      if $re == 1 then
        test($pat; (if $ic == 1 then "i" else "" end))
      elif $ic == 1 then
        test($esc; "i")
      else
        index($pat) != null
      end;
    def node_matches:
      .[0] as $p | .[1] as $v |
      (
        (($p | length) > 0) and (($p[-1] | type) == "string") and
        ($p[-1] | str_matches)
      ) or (
        ($v | type) as $t |
        if $t == "string" then ($v | str_matches)
        elif $t == "number" or $t == "boolean" or $t == "null" then
          ($v | tostring | str_matches)
        else false end
      );
    def take_matches(stream):
      if $max == null then stream else limit($max; stream) end;
    def format_entry($p; $v):
      ($v | tojson) as $raw |
      ($raw | utf8bytelength) as $bytes |
      (
        if ($p | length) > 0 and (($p[-1] | type) == "string") then
          ($p[-1] | tojson) + ": " + $raw
        else
          $raw
        end
        | if length > 200 then .[0:197] + "..." else . end
      ) as $snip |
      "\($p | format_jsonpath)\t\($bytes)\t\($snip)";
    . as $doc |
    if $ctx == 0 then
      take_matches(doc_entries([]) | select(node_matches)) |
      format_entry(.[0]; .[1])
    else
      [take_matches(doc_entries([]) | select(node_matches) | .[0])] as $matches |
      def expand_ctx($m):
        if ($m | length) == 0 then $m
        else
          ($m[:-1]) as $par | ($m[-1]) as $last |
          ($doc | getpath($par)) as $pnode |
          if ($pnode | type) == "object" then
            ($pnode | keys_unsorted) as $ks |
            ($ks | index($last)) as $idx |
            range([$idx - $ctx, 0] | max; [$idx + $ctx + 1, ($ks | length)] | min) |
            $par + [$ks[.]]
          else
            ($pnode | length) as $plen |
            range([$last - $ctx, 0] | max; [$last + $ctx + 1, $plen] | min) |
            $par + [.]
          end
        end;
      (reduce ($matches[] | expand_ctx(.)) as $p ({seen: {}, out: []};
        ($p | tojson) as $k |
        if .seen[$k] then . else .seen[$k] = true | .out += [$p] end
      ) | .out[]) as $p |
      format_entry($p; ($doc | getpath($p)))
    end
  ' -r --arg pat "$pat" --argjson re "$re_flag" --argjson ic "$ic_flag" --argjson ctx "$ctx" --argjson max "$max_json"
}
agy_json_read() {
  local file="$1" addr="$2"
  if [ -z "$addr" ]; then addr='$'; fi
  _agy_json_jq "$file" '
    ($addr | parse_jsonpath) as $p |
    if has_path($p) then getpath($p)
    else ("error: address not found: " + $addr + "\n") | halt_error(1)
    end
  ' --arg addr "$addr"
}
`.trim().replaceAll('\\${', '${'),
}

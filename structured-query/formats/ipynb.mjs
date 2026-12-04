// The notebook stays data: jq reads source but never evaluates it or renders MIME bundles.
const source = String.raw`
def source: .source // "" | if type == "array" then join("") else . end;
def rows: source | if . == "" then [] else split("\n") | if last == "" then .[:-1] else . end end;
def printable: gsub("[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]"; "�");`

export default {
  id: "ipynb",
  shell: String.raw`
# Native Windows jq otherwise translates LF even inside raw notebook source.
_agy_ipynb_jq() {
  case "$OSTYPE" in msys*|cygwin*) jq --binary "$@" ;; *) jq "$@" ;; esac
}
agy_ipynb_detect() {
  [ "$2" = ipynb ] || return 1
  printf 'ipynb\tjsonpath\tjq\n'
}
agy_ipynb_outline() {
  [ -z "${'${2-}'}" ] || return 0
  _agy_ipynb_jq -r '${source}
    .cells | to_entries[] | (.key + 1) as $n | .value |
    (if .cell_type == "markdown" then
       first(rows[] | capture("^ {0,3}#{1,6}[ \\t]+(?<heading>.+)").heading) // ""
     else "" end) as $heading |
    ["cell:\($n)", (source | utf8bytelength),
     (.cell_type + (if $heading == "" then "" else ": " + $heading end) | printable)] | @tsv' < "$1"
}
agy_ipynb_search() {
  _agy_ipynb_jq -r --arg p "$2" --arg regex "$3" --arg fold "$4" --argjson ctx "$5" --argjson max "$6" '${source}
    # Quote regex metacharacters for Unicode case-folded literal searches.
    def quoted: split("") | map(. as $c | if "\\.^$|?*+()[]{}" | contains($c) then "\\" + $c else $c end) | join("");
    (if $regex == "0" and $fold == "1" then $p | quoted else $p end) as $pattern |
    def matches: if $regex == "0" and $fold == "0" then contains($p)
                 else test($pattern; if $fold == "1" then "i" else "" end) end;
    .cells as $cells |
    [limit($max; range($cells|length) as $c | ($cells[$c] | rows) as $r |
       range($r|length) as $i | select($r[$i] | matches) | [$c, $i])] |
    group_by(.[0])[] | .[0][0] as $c | ($cells[$c] | rows) as $r |
    [ .[][1] as $i | range(([0, $i-$ctx]|max); ([($r|length), $i+$ctx+1]|min)) ] | unique[] as $i |
    ["cell:\($c+1):\($i+1)", ($r[$i]|utf8bytelength), ($r[$i]|printable)] | @tsv' < "$1"
}
agy_ipynb_read() {
  _agy_ipynb_jq -j --arg address "$2" '${source}
    ($address | select(test("^(cell:)?[1-9][0-9]*(:[1-9][0-9]*)?\\z")) |
     sub("^cell:"; "") | split(":") | map(tonumber - 1)) as $a |
    .cells[$a[0]] // empty |
    if ($a|length) == 2 then (rows[$a[1]] // empty | printable + "\n")
    else (source | printable),
      (if (.outputs // [] | length) > 0 then
         "\n[outputs: \(.outputs|length)]\n",
         (.outputs[] | [(.output_type // "unknown"), ((.data // {}) | keys[])] | @tsv | printable | . + "\n")
       else empty end)
    end' < "$1"
}
`.trim(),
}

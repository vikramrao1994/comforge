set -u
# The public example as it is, and the same with one guard taken out of its source: published packages, real engine.
export DEBIAN_FRONTEND=noninteractive
(apt-get update -qq && apt-get install -y -qq --no-install-recommends clang bubblewrap >/dev/null) 2>/dev/null
mkdir -p /ship/out ~/.config/comforge
for v in broken fixed; do
  mkdir -p /work/$v; cd /work/$v; cp -R /ship/models /ship/comforge.models.json .
  [ $v = broken ] && sed -i 's/ || s.taken \&\& m.keeps(3u32) {/ {/' models/src/download.blood
  git init -q -b main; git config user.name t; git config user.email t@example.com
  git remote add origin https://github.com/acme/widgets.git
  echo '{"name":"widgets","private":true,"type":"module"}' > package.json; echo node_modules > .gitignore
  npm install --no-audit --no-fund --save-exact @comforge/verification@0.2.0 @comforge/cli@0.31.0 > /dev/null 2>&1
  npx comforge init --write --offline --base-branch main > /dev/null
  node -e 'const f=require("fs"),p="comforge.config.json",c=JSON.parse(f.readFileSync(p));(c.verification??={}).engine={enabled:true};f.writeFileSync(p,JSON.stringify(c,null,2))'
  git add -A; git commit -qm $v
  npx comforge verification build --archive /ship/blood.tar.gz --out /work/engine-$v --json > /work/built.json
  echo "$v build exit $?" >&2
  (umask 077; node -p 'JSON.stringify(JSON.parse(require("fs").readFileSync("/work/built.json")).registration)' > ~/.config/comforge/verification-engines.json)
  npx comforge verification check --model acme-download/v1 --json > /ship/out/$v.json
  echo "$v check exit $?" >&2
  npx comforge verification check --model acme-download/v1 > /ship/out/$v.txt
done
diff -u /work/broken/models/src/download.blood /work/fixed/models/src/download.blood > /ship/out/repair.diff
tar c -C /ship/out .

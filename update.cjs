const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {pathToFileURL} = require('node:url')
const {join} = path
const home = __dirname
const cache = join(home,'.haiwo')
const repo = 'https://github.com/Wobbe613/HaiWO-ERP.git'
const active = join(cache,'active')
const exists = fs.existsSync

function run(cwd, exe, args, options={}) {
  return execFileSync(exe,args,{cwd,stdio:'inherit',timeout:600000,...options})
}
function prepare() {
  const mirror = join(cache,'source.git')
  if (!exists(join(mirror,'HEAD'))) run(cache,'git',['init','--bare',mirror])
  run(mirror,'git',['fetch','--no-tags','--depth=1',repo,'refs/heads/main'],{timeout:120000})
  const id = run(mirror,'git',['rev-parse','FETCH_HEAD'],{encoding:'utf8',stdio:'pipe'}).trim()
  const target = join(cache,id)
  if (exists(join(target,'.ready'))) return target
  const stage = fs.mkdtempSync(join(cache,'build-'))
  try {
    run(mirror,'git',['read-tree',id])
    run(mirror,'git',['--work-tree='+stage,'checkout-index','--all'])
    for (const part of ['server','web']) {
      const cwd = join(stage,part)
      const npm = (...args) => process.platform==='win32'
        ? run(cwd,'cmd.exe',['/d','/c','npm.cmd',...args])
        : run(cwd,'npm',args)
      npm('ci','--replace-registry-host=always','--registry=https://registry.npmjs.org','--no-audit','--no-fund')
      if (part==='web') npm('run','build')
    }
    for (const file of ['web/dist/index.html','server/src/index.js','server/start-local.mjs'])
      fs.accessSync(join(stage,file))
    fs.writeFileSync(join(stage,'.ready'),id)
    fs.renameSync(stage,target)
    return target
  } catch (error) {
    fs.rmSync(stage,{recursive:true,force:true})
    throw error
  }
}

function previous() {
  const id = exists(active) && fs.readFileSync(active,'utf8').trim()
  return id && /^[a-f0-9]{40}$/.test(id) && exists(join(cache,id,'.ready')) ? join(cache,id) : home
}

function select(old) {
  let next
  try { next = prepare() }
  catch (err) {
    console.warn('更新失败，继续使用本地版本。',err.code || err.status)
    next = old
  }
  return next
}

async function launch() {
  const old = previous()
  const next = select(old)
  process.env.HAIWO_ENV_FILE = join(home,'server','.env')
  process.env.ERP_DATA_DIR ||= join(home,'server','data')
  const {config} = await import(pathToFileURL(join(next,'server/src/config.js')))
  const url = 'http://127.0.0.1:'+config.port
  const ps = script => run(home,'powershell.exe',['-NoProfile','-NonInteractive','-Command',script])
  if (next!==old) {
    // Only stop the exact Node entry point launched by start-local.mjs.
    process.env.HAIWO_PORT = String(config.port)
    process.env.HAIWO_ENTRY = join(old,'server','src','index.js')
    ps(`
      $ErrorActionPreference='Stop'
      $listeners = @(Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq $env:HAIWO_PORT)
      if ($listeners.Count -gt 0) {
        if ($listeners.Count -ne 1) {throw 'Multiple listeners'}
        $proc = Get-CimInstance Win32_Process -Filter ("ProcessId="+$listeners[0].OwningProcess)
        if ($proc.Name -ne 'node.exe' -or !$proc.CommandLine.EndsWith('"'+$env:HAIWO_ENTRY+'"')) {
          throw 'Port occupied. Close the old ERP or reboot first.'
        }
        $handle = Get-Process -Id $proc.ProcessId
        Stop-Process -InputObject $handle -ErrorAction Stop
        if (!$handle.WaitForExit(15000)) {throw 'ERP still running'}
      }
    `)
    if (exists(config.dataDir)) {
      const backup = join(home,'backups',String(Date.now()))
      console.log('备份本地数据',backup)
      fs.cpSync(config.dataDir,join(backup,'data'),{recursive:true})
      if (exists(process.env.HAIWO_ENV_FILE)) fs.copyFileSync(process.env.HAIWO_ENV_FILE,join(backup,'.env'))
    }
  }
  run(next,process.execPath,['server/start-local.mjs'],{timeout:120000})
  if (next!==old) {
    fs.writeFileSync(active+'.tmp',path.basename(next))
    fs.renameSync(active+'.tmp',active)
  }
  console.log('当前版本',next===home?'原始版本':path.basename(next).slice(0,8))
  ps("Start-Process '"+url+"'")
}

if (require.main===module) {
  fs.mkdirSync(cache,{recursive:true})
  const lock = new (require('node:net').Server)()
  lock.on('error',()=>{ console.error('更新器已运行或端口 43109 被占用'); process.exitCode=1 })
  lock.listen(43109,'127.0.0.1',()=>launch().catch(e=>{
    console.error('启动失败，请检查上方信息及 server/data/service-error.log',e.message)
    process.exitCode=1
  }).finally(()=>lock.close()))
}
module.exports={prepare,previous,select}

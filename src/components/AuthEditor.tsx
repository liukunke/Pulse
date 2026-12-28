import { KeyRound, UserRound, Link2, ShieldCheck, ShieldOff, Info } from 'lucide-react'
import type { AuthConfig, AuthType } from '../types'

interface AuthEditorProps {
  auth: AuthConfig
  onChange: (auth: AuthConfig) => void
}

const AUTH_TYPES: { value: AuthType; label: string }[] = [
  { value: 'none', label: 'No Auth' },
  { value: 'apikey', label: 'API Key' },
  { value: 'basic', label: 'Basic Auth' },
  { value: 'bearer', label: 'Bearer Token' },
  { value: 'jwt', label: 'JWT Bearer' },
  { value: 'oauth2', label: 'OAuth 2.0 (Token)' },
]

export function AuthEditor({ auth, onChange }: AuthEditorProps) {
  const patch = (p: Partial<AuthConfig>) => onChange({ ...auth, ...p })

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="shrink-0 border-b border-subtle px-4 py-3">
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-mid">
          Auth type
        </div>
        <div className="relative inline-block w-[280px]">
          <select
            value={auth.type}
            onChange={(e) => patch({ type: e.target.value as AuthType })}
            className="w-full appearance-none rounded-lg border border-brand/60 bg-white py-2 pl-3 pr-8 text-xs font-medium text-ink shadow-[0_0_0_3px_#d9775715]"
          >
            {AUTH_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <ShieldIcon type={auth.type} />
        </div>
      </div>

      <div className="px-4 py-4">
        {auth.type === 'none' && (
          <div className="flex items-start gap-3 rounded-lg border border-subtle bg-[#faf9f5] px-4 py-3">
            <ShieldOff size={16} className="mt-0.5 shrink-0 text-mid" />
            <div className="text-xs text-mid">
              <p className="font-medium text-ink">不使用鉴权</p>
              <p className="mt-1 text-[11px]">请求不会携带任何 Authorization 信息。</p>
            </div>
          </div>
        )}

        {auth.type === 'apikey' && (
          <div className="max-w-xl space-y-4">
            <p className="flex items-center gap-1.5 text-xs text-mid">
              <KeyRound size={13} /> API Key 会作为请求头或查询参数发送。
            </p>
            <Field label="Key">
              <input
                value={auth.apiKeyName}
                onChange={(e) => patch({ apiKeyName: e.target.value })}
                placeholder="X-API-Key"
                className={inputClass}
                spellCheck={false}
              />
            </Field>
            <Field label="Value">
              <input
                value={auth.apiKeyValue}
                onChange={(e) => patch({ apiKeyValue: e.target.value })}
                placeholder="your-api-key"
                className={inputClass}
                spellCheck={false}
              />
            </Field>
            <Field label="Add to">
              <div className="flex gap-1">
                {(['header', 'query'] as const).map((v) => (
                  <button
                    key={v}
                    onClick={() => patch({ apiKeyIn: v })}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      auth.apiKeyIn === v
                        ? 'bg-ink text-white'
                        : 'border border-subtle text-mid hover:bg-subtle'
                    }`}
                  >
                    {v === 'header' ? 'Header' : 'Query Params'}
                  </button>
                ))}
              </div>
            </Field>
          </div>
        )}

        {auth.type === 'basic' && (
          <div className="max-w-xl space-y-4">
            <p className="flex items-center gap-1.5 text-xs text-mid">
              <UserRound size={13} /> 使用 Base64 编码的 username:password 设置 Authorization 头。
            </p>
            <Field label="Username">
              <input
                value={auth.username}
                onChange={(e) => patch({ username: e.target.value })}
                placeholder="username"
                className={inputClass}
                autoComplete="off"
              />
            </Field>
            <Field label="Password">
              <input
                type="password"
                value={auth.password}
                onChange={(e) => patch({ password: e.target.value })}
                placeholder="password"
                className={inputClass}
                autoComplete="new-password"
              />
            </Field>
          </div>
        )}

        {(auth.type === 'bearer' || auth.type === 'jwt' || auth.type === 'oauth2') && (
          <div className="max-w-xl space-y-4">
            <p className="flex items-center gap-1.5 text-xs text-mid">
              <Link2 size={13} />
              {auth.type === 'oauth2'
                ? '粘贴已获取的 Access Token，将作为 Bearer Token 发送。'
                : auth.type === 'jwt'
                  ? '粘贴 JWT，将作为 Bearer Token 发送。'
                  : 'Token 将作为 Bearer Token 发送。'}
            </p>
            <Field label={auth.type === 'bearer' ? 'Token' : auth.type === 'jwt' ? 'JWT Token' : 'Access Token'}>
              <textarea
                value={auth.token}
                onChange={(e) => patch({ token: e.target.value })}
                placeholder="paste token here"
                className={`${inputClass} h-24 resize-none py-2 font-mono`}
                spellCheck={false}
              />
            </Field>
          </div>
        )}

        <div className="mt-8 flex items-start gap-2 rounded-lg border border-sky-200/70 bg-sky-50/60 px-3 py-2.5 text-[11px] text-sky-800">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span>
            多步骤握手的鉴权方式（Digest、Hawk、OAuth 1.0、完整 OAuth 2.0 授权码流程、AWS Signature、NTLM）
            需要交互式令牌交换，本轻量版暂不支持。如需使用，请在 Headers 中手动填入相应值。
          </span>
        </div>
      </div>
    </div>
  )
}

function ShieldIcon({ type }: { type: AuthType }) {
  return (
    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-mid">
      {type === 'none' ? <ShieldOff size={13} /> : <ShieldCheck size={13} className="text-emerald-600" />}
    </span>
  )
}

const inputClass =
  'w-full rounded-lg border border-subtle bg-white px-3 py-2 text-xs placeholder:text-mid/50 focus:border-brand/60 focus:shadow-[0_0_0_3px_#d9775715]'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-medium text-mid">{label}</label>
      {children}
    </div>
  )
}

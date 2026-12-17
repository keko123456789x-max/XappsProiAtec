import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

export default function Home() {
  const [status, setStatus] = useState<'loading' | 'connected' | 'error'>('loading')
  const [message, setMessage] = useState('A testar ligação ao Supabase...')

  useEffect(() => {
    async function checkSupabase() {
      try {
        const { error } = await supabase.auth.getSession()
        if (error) {
          setStatus('error')
          setMessage(`Erro na ligação: ${error.message}`)
          return
        }
        setStatus('connected')
        setMessage('Ligado ao Supabase com sucesso!')
      } catch (err) {
        setStatus('error')
        setMessage('Falha inesperada ao contactar o Supabase.')
      }
    }

    checkSupabase()
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', padding: '24px', maxWidth: 720, margin: '0 auto' }}>
      <h1>XappsProiAtec</h1>
      <p>
        <strong>Estado:</strong> {message}
      </p>
      {status === 'connected' && (
        <p>Projeto Supabase ligado e pronto para avançar com o Xproiatec 5.0.</p>
      )}
    </main>
  )
}

'use client'

import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react'
import { replaceUrl } from '@/lib/auth/clientNavigation'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import {
  pendingRequestReturnTo,
  getCurrentRelativeUrl,
  peekAuthResumeStateForReturnTo,
  type AuthResumeState,
} from '@/lib/auth/authResume'

export type AuthIntent = 'renter' | 'host'
export type AuthEntryMode = 'mixed' | 'login'

export interface OpenAuthModalOptions {
  intent?: AuthIntent
  entryMode?: AuthEntryMode
  returnTo?: string
  resumeState?: AuthResumeState
  contextMessage?: string
}

interface AuthModalState {
  isOpen: boolean
  intent: AuthIntent
  entryMode: AuthEntryMode
  returnTo: string | null
  resumeState: AuthResumeState | null
  contextMessage?: string
}

interface AuthModalContextValue extends AuthModalState {
  openAuthModal: (options?: OpenAuthModalOptions) => void
  closeAuthModal: () => void
}

const AuthModalContext = createContext<AuthModalContextValue | null>(null)

export function useAuthModal() {
  const context = useContext(AuthModalContext)
  if (!context) {
    throw new Error('useAuthModal must be used within an AuthModalProvider')
  }
  return context
}

interface AuthModalProviderProps {
  children: ReactNode
}

export function AuthModalProvider({ children }: AuthModalProviderProps) {
  const { user, loading } = useCurrentUser()
  
  const [state, setState] = useState<AuthModalState>({
    isOpen: false,
    intent: 'renter',
    entryMode: 'login',
    returnTo: null,
    resumeState: null,
    contextMessage: undefined,
  })

  // Auto-close modal when user becomes authenticated
  useEffect(() => {
    if (user && state.isOpen) {
      setState(prev => ({ ...prev, isOpen: false }))
    }
  }, [user, state.isOpen])

  useEffect(() => {
    const currentReturnTo = getCurrentRelativeUrl()
    const pending = pendingRequestReturnTo()
    if (pending) {
      const { pathname, search } = window.location
      const params = new URLSearchParams(search)
      const signingIn = ['/auth/login', '/auth/register', '/auth/complete-profile'].includes(pathname)
      // A failed provider sign-in reaches the login page without a return address.
      if (signingIn && (params.get('returnTo') ?? params.get('next') ?? pending) === pending) return
      // A provider can finish sign-in at the default destination instead of the venue.
      if (currentReturnTo === '/search') {
        if (loading) return
        if (user) {
          replaceUrl(pending)
          return
        }
      }
    }
    // Discard drafts when another page loads.
    peekAuthResumeStateForReturnTo(currentReturnTo)
  })

  const openAuthModal = useCallback((options?: OpenAuthModalOptions) => {
    const currentReturnTo = options?.returnTo ?? getCurrentRelativeUrl()
    setState({
      isOpen: true,
      intent: options?.intent ?? 'renter',
      entryMode: options?.entryMode ?? 'login',
      returnTo: currentReturnTo,
      resumeState: options?.resumeState ?? null,
      contextMessage: options?.contextMessage,
    })
  }, [])

  const closeAuthModal = useCallback(() => {
    setState(prev => ({ ...prev, isOpen: false }))
  }, [])

  return (
    <AuthModalContext.Provider
      value={{
        ...state,
        openAuthModal,
        closeAuthModal,
      }}
    >
      {children}
    </AuthModalContext.Provider>
  )
}

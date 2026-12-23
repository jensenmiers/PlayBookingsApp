'use client'

import Link from 'next/link'
import { useState, useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { AuthLegalFooter } from '@/components/auth/auth-legal-footer'
import { useAuthModal } from '@/contexts/AuthModalContext'
import { buildAuthInitiationPath, buildLoginPath, buildRegisterPath } from '@/lib/auth/oauthFlow'
import { navigateToUrl } from '@/lib/auth/clientNavigation'
import { persistAuthResumeState } from '@/lib/auth/authResume'

export function AuthModal() {
  const { isOpen, intent, entryMode, returnTo, resumeState, contextMessage, closeAuthModal } = useAuthModal()
  const [loading, setLoading] = useState(false)

  // Reset state when modal closes
  useEffect(() => {
    if (!isOpen) {
      setLoading(false)
    }
  }, [isOpen])

  const handleGoogleAuth = () => {
    try {
      setLoading(true)
      if (returnTo && resumeState) {
        persistAuthResumeState({
          returnTo,
          resumeState,
        })
      }

      navigateToUrl(buildAuthInitiationPath({
        returnTo,
        intent,
      }))
    } catch (error) {
      console.error('Error during redirect authentication:', error)
      setLoading(false)
    }
  }

  const handleEmailNavigation = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (returnTo && resumeState?.type === 'request-to-book') {
      // Leave the page before a modal rerender can consume the draft on the venue.
      event.preventDefault()
      persistAuthResumeState({ returnTo, resumeState })
      navigateToUrl(event.currentTarget.getAttribute('href')!)
      return
    }
    closeAuthModal()
  }

  const isHostEntry = intent === 'host'
  const isMixedEntry = entryMode === 'mixed' && !isHostEntry

  // Dynamic content based on intent
  const title = contextMessage 
    ? 'Sign In Required'
    : isHostEntry
      ? 'Become a Host' 
      : isMixedEntry
        ? 'Welcome to Play Bookings 🏀'
        : 'Welcome Back'

  const description = contextMessage 
    ?? (isHostEntry
      ? 'Create your host account to list your courts and start earning revenue'
      : isMixedEntry
        ? 'Book courts, manage reservations, save your favorite gyms.'
        : 'Sign in to book courts and manage your reservations')

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && closeAuthModal()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="space-y-3 text-center">
          {isHostEntry && !contextMessage && (
            <div className="mx-auto mb-s inline-flex items-center gap-s rounded-full bg-primary-400/15 px-l py-s text-sm font-semibold text-primary-400">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              Host Registration
            </div>
          )}
          <DialogTitle className="text-2xl font-bold font-serif text-secondary-50">
            {title}
          </DialogTitle>
          <DialogDescription className="text-secondary-50/60">
            {description}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-l">
          <Button
            onClick={handleGoogleAuth}
            disabled={loading}
            className="w-full rounded-xl bg-primary-400 py-m text-base text-secondary-900 hover:bg-primary-500"
            size="lg"
          >
            {loading ? (
              <div className="flex items-center space-x-2">
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-secondary-50 border-t-transparent" />
                <span>Redirecting to Google...</span>
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <svg className="h-5 w-5" viewBox="0 0 24 24">
                  <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                <span>Continue with Google</span>
              </div>
            )}
          </Button>

          {loading && (
            <p className="text-center text-sm text-secondary-50/50">
              Continue the sign-in in this window. We&apos;ll bring you back here after approval.
            </p>
          )}

          {isMixedEntry ? (
            <div className="grid gap-m sm:grid-cols-2">
              <Button
                asChild
                variant="outline"
                size="lg"
                className="w-full rounded-xl py-m text-base"
              >
                <Link href={buildLoginPath({ returnTo, intent })} onClick={handleEmailNavigation}>
                  Log in with Email
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="w-full rounded-xl py-m text-base"
              >
                <Link href={buildRegisterPath({ returnTo, intent })} onClick={handleEmailNavigation}>
                  Create account
                </Link>
              </Button>
            </div>
          ) : (
            <Button
              asChild
              variant="outline"
              size="lg"
              className="w-full rounded-xl py-m text-base"
            >
              <Link
                href={isHostEntry ? buildRegisterPath({ returnTo, intent }) : buildLoginPath({ returnTo, intent })}
                onClick={handleEmailNavigation}
              >
                {isHostEntry ? 'Continue with Email' : 'Log in with Email'}
              </Link>
            </Button>
          )}

          <AuthLegalFooter className="space-y-2 text-center text-xs text-secondary-50/55" />
        </div>
      </DialogContent>
    </Dialog>
  )
}

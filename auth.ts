import { PrismaAdapter } from '@auth/prisma-adapter';
import NextAuth, { type NextAuthConfig } from 'next-auth';
import GitHub from 'next-auth/providers/github';
import Google from 'next-auth/providers/google';
import { getPrismaClient } from '@/lib/prisma';

export function getConfiguredOAuthProviders(): { github: boolean; google: boolean } {
  const github = Boolean(
    process.env.AUTH_GITHUB_ID?.trim() && process.env.AUTH_GITHUB_SECRET?.trim(),
  );
  const google = Boolean(
    process.env.AUTH_GOOGLE_ID?.trim() && process.env.AUTH_GOOGLE_SECRET?.trim(),
  );
  return { github, google };
}

function buildAuthConfig(): NextAuthConfig {
  const providers: NextAuthConfig['providers'] = [];

  if (process.env.AUTH_GITHUB_ID?.trim() && process.env.AUTH_GITHUB_SECRET?.trim()) {
    providers.push(
      GitHub({
        clientId: process.env.AUTH_GITHUB_ID.trim(),
        clientSecret: process.env.AUTH_GITHUB_SECRET.trim(),
      }),
    );
  }

  if (process.env.AUTH_GOOGLE_ID?.trim() && process.env.AUTH_GOOGLE_SECRET?.trim()) {
    providers.push(
      Google({
        clientId: process.env.AUTH_GOOGLE_ID.trim(),
        clientSecret: process.env.AUTH_GOOGLE_SECRET.trim(),
      }),
    );
  }

  const prisma = getPrismaClient();

  return {
    ...(prisma ? { adapter: PrismaAdapter(prisma) } : {}),
    providers,
    session: { strategy: 'jwt' },
    trustHost: true,
    callbacks: {
      jwt({ token, user }) {
        if (user?.id) {
          token.id = user.id;
        }
        return token;
      },
      session({ session, token }) {
        if (session.user) {
          const resolvedId =
            typeof token.id === 'string' && token.id
              ? token.id
              : typeof token.sub === 'string'
                ? token.sub
                : '';
          if (resolvedId) {
            session.user.id = resolvedId;
          }
        }
        return session;
      },
    },
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth(buildAuthConfig());

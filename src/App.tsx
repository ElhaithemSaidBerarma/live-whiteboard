import { lazy, Suspense } from 'react'
import { LazyMotion, MotionConfig, domAnimation } from 'framer-motion'
import { Route, Routes } from 'react-router-dom'
import { ToastProvider } from './components/ui'

const Home = lazy(() => import('./pages/Home').then((m) => ({ default: m.Home })))
const Board = lazy(() => import('./pages/Board').then((m) => ({ default: m.Board })))

export default function App() {
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <Suspense fallback={<div className="min-h-dvh bg-bg" />}>
            <Routes>
              <Route path="/b/:id" element={<Board />} />
              <Route path="*" element={<Home />} />
            </Routes>
          </Suspense>
        </ToastProvider>
      </MotionConfig>
    </LazyMotion>
  )
}

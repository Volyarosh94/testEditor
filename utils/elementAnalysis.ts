import type { ElementInfo, ElementPosition } from '@/types/editor'

interface FiberNodeSource {
  fileName?: string
  lineNumber?: number
  columnNumber?: number
}

interface FiberNode {
  type?: any
  _source?: FiberNodeSource
  __source?: FiberNodeSource
  _debugSource?: FiberNodeSource
  _debugOwner?: FiberNode
  _debugStack?: Error
  _debugInfo?: any
  return?: FiberNode
  elementType?: any
  tag?: number
  stateNode?: any
  displayName?: string
  name?: string
}

/**
 * Parses an error stack trace to find the position in the original .tsx/.jsx file.
 */
function parseStackTrace(stack: Error | string): ElementPosition | null {
  const stackString = stack instanceof Error ? stack.stack || '' : stack
  if (!stackString) return null

  const lines = stackString.split('\n')

  for (const line of lines) {
    const patterns = [
      /webpack-internal:.*?\/([^/]+\.(?:tsx|jsx)):(\d+):(\d+)/,
      /([^/\s]+\.(?:tsx|jsx))[\s:](\d+):(\d+)/,
      /\(([^)]+\.(?:tsx|jsx)):(\d+):(\d+)\)/,
    ]

    for (const pattern of patterns) {
      const match = line.match(pattern)
      if (match) {
        const line_num = parseInt(match[match.length - 2], 10)
        const col_num = parseInt(match[match.length - 1], 10)

        if (line_num > 0) {
          return {
            line: line_num,
            column: col_num,
          }
        }
      }
    }
  }

  return null
}

/**
 * Iteratively searches the Fiber tree for the position by checking all known debug properties.
 */
function findPositionInTree(fiber: FiberNode): ElementPosition | null {
  const source = fiber._source || fiber.__source || fiber._debugSource
  if (source && source.lineNumber && source.lineNumber > 0) {
    return {
      line: source.lineNumber,
      column: source.columnNumber || 0,
    }
  }

  if (fiber._debugStack) {
    const parsed = parseStackTrace(fiber._debugStack)
    if (parsed && parsed.line > 0) {
      return parsed
    }
  }

  if (fiber._debugOwner) {
    const ownerSource = fiber._debugOwner._source ||
        fiber._debugOwner.__source ||
        fiber._debugOwner._debugSource

    if (ownerSource && ownerSource.lineNumber && ownerSource.lineNumber > 0) {
      return {
        line: ownerSource.lineNumber,
        column: ownerSource.columnNumber || 0,
      }
    }
    if (fiber._debugOwner._debugStack) {
      const parsed = parseStackTrace(fiber._debugOwner._debugStack)
      if (parsed && parsed.line > 0) {
        return parsed
      }
    }
  }

  if (fiber._debugInfo) {
    const infoSource = (fiber._debugInfo as any)._source ||
        (fiber._debugInfo as any).__source ||
        (fiber._debugInfo as any)._debugSource

    if (infoSource && infoSource.lineNumber && infoSource.lineNumber > 0) {
      return {
        line: infoSource.lineNumber,
        column: infoSource.columnNumber || 0,
      }
    }
  }

  return null
}

/**
 * Analyzes an HTML element to extract React Fiber information, including component
 * hierarchy, source code position, and styles.
 */
export function getElementInfo(element: HTMLElement): ElementInfo {
  const fallbackInfo: ElementInfo = {
    componentName: 'Unknown',
    position: { line: 0, column: 0 },
    parentChain: ['Could not analyze'],
    computedStyles: getComputedStylesObject(element),
    tagName: element.tagName.toLowerCase(),
  }

  const fiberKey = Object.keys(element).find(key =>
      key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')
  )
  if (!fiberKey) return fallbackInfo

  const internalFiber = (element as any)[fiberKey] as FiberNode
  if (!internalFiber) return fallbackInfo

  let componentName = 'UnknownComponent'
  let position: ElementPosition = { line: 0, column: 0 }
  const parentChain: string[] = []
  let hasFoundComponent = false
  let hasFoundPosition = false
  let current: FiberNode | undefined = internalFiber

  while (current) {
    const type = current.type
    const elementType = current.elementType
    let name: string | null = null

    if (typeof type === 'string') {
      name = type
    } else if (typeof type === 'function') {
      name = type.displayName || type.name || null
    } else if (typeof elementType === 'function') {
      name = elementType.displayName || name || null
    } else if (type && typeof type === 'object') {
      name = type.displayName || type.name || null
    }

    if (name) {
      parentChain.push(name)
    }

    if (!hasFoundPosition) {
      const foundPosition = findPositionInTree(current)
      if (foundPosition && foundPosition.line > 0) {
        position = foundPosition
        hasFoundPosition = true
      }
    }

    if (!hasFoundComponent && name && typeof type !== 'string') {
      componentName = name
      hasFoundComponent = true
    }

    current = current.return
  }

  const filteredParentChain = parentChain
      .filter(name => {
        if (!name) return false
        const lowerName = name.toLowerCase()

        const internalComponents = [
          'hotreload', 'httpaccessfallbackboundary', 'redirectboundary',
          'segmentviewnode', 'scrollandfocushandler', 'innerscrollandfocushandler',
          'loadingboundary', 'errorboundary', 'notfoundboundary',
          'renderfrompromise', 'bailouttosuspenseboundary', 'html',
          'body', 'head', 'suspense', 'fragment', 'clientpageroot',
        ]

        if (internalComponents.some(internal => lowerName.includes(internal))) {
          return false
        }

        return (
            !lowerName.includes('context') &&
            !lowerName.includes('router') &&
            !lowerName.includes('root') &&
            !lowerName.includes('provider') &&
            !lowerName.startsWith('_') &&
            name !== 'Fragment'
        )
      })
      .reverse()

  if (!hasFoundComponent && filteredParentChain.length > 0) {
    const firstComponent = filteredParentChain.find(name => {
      const isHtmlTag = /^[a-z]+$/.test(name)
      return !isHtmlTag
    })
    componentName = firstComponent || filteredParentChain[filteredParentChain.length - 1]
  }

  return {
    componentName,
    position,
    parentChain: filteredParentChain,
    computedStyles: getComputedStylesObject(element),
    tagName: element.tagName.toLowerCase(),
  }
}

/**
 * Extracts a predefined list of computed CSS styles from an HTML element.
 */
export function getComputedStylesObject(element: HTMLElement): Record<string, string> {
  const computed = window.getComputedStyle(element)
  const styles: Record<string, string> = {}

  const properties = [
    'display', 'position', 'width', 'height', 'padding', 'margin', 'border',
    'backgroundColor', 'color', 'fontSize', 'fontFamily', 'fontWeight',
    'lineHeight', 'textAlign', 'flexDirection', 'justifyContent', 'alignItems',
    'gap', 'zIndex', 'opacity', 'transform', 'transition',
  ]

  properties.forEach(prop => {
    styles[prop] = computed.getPropertyValue(prop)
  })

  return styles
}
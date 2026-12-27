package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Figma's smooth corners ("corner smoothing"), after the figma-squircle package: each corner eases out of the
 * straight edge through a curve, a short arc and a curve, instead of a plain quarter circle. 0.6 is iOS's smoothing.
 */
class Squircle(
    private val topStart: Dp,
    private val topEnd: Dp = topStart,
    private val bottomEnd: Dp = topStart,
    private val bottomStart: Dp = topStart,
    private val smoothing: Float = 0.6f,
) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val ltr = layoutDirection == LayoutDirection.Ltr
        val px = { r: Dp -> with(density) { r.toPx() } }
        val tl = px(if (ltr) topStart else topEnd)
        val tr = px(if (ltr) topEnd else topStart)
        val br = px(if (ltr) bottomEnd else bottomStart)
        val bl = px(if (ltr) bottomStart else bottomEnd)
        val w = size.width
        val h = size.height
        val budget = min(w, h) / 2
        val path = Path()
        val ptr = smoothCorner(tr, budget, smoothing)
        val pbr = smoothCorner(br, budget, smoothing)
        val pbl = smoothCorner(bl, budget, smoothing)
        val ptl = smoothCorner(tl, budget, smoothing)

        path.moveTo(w - ptr.p, 0f)
        // Clockwise from the top right: along the top, down the right, back along the bottom, up the left.
        path.smoothCornerTo(w, 0f, 1f, 0f, 0f, 1f, ptr)
        path.smoothCornerTo(w, h, 0f, 1f, -1f, 0f, pbr)
        path.smoothCornerTo(0f, h, -1f, 0f, 0f, -1f, pbl)
        path.smoothCornerTo(0f, 0f, 0f, -1f, 1f, 0f, ptl)
        path.close()
        return Outline.Generic(path)
    }

    override fun equals(other: Any?) = other is Squircle && other.topStart == topStart && other.topEnd == topEnd &&
        other.bottomEnd == bottomEnd && other.bottomStart == bottomStart && other.smoothing == smoothing

    override fun hashCode() = listOf(topStart, topEnd, bottomEnd, bottomStart, smoothing).hashCode()
}

/** One smoothed corner's measures: how far it reaches along each edge ([p]), its curves' lengths and its arc. */
internal class SmoothCorner(val r: Float, val p: Float, val a: Float, val b: Float, val c: Float, val d: Float, val arc: Float)

/**
 * figma-squircle's getPathParamsForCorner, without preserveSmoothing: smoothing gives way when the side is short.
 * [budget] is how far along each edge the corner may reach.
 */
internal fun smoothCorner(radius: Float, budget: Float, smoothing: Float = 0.6f): SmoothCorner {
    val r = min(radius, budget)
    if (r <= 0f) return SmoothCorner(0f, 0f, 0f, 0f, 0f, 0f, 0f)
    val smooth = min(smoothing, budget / r - 1).coerceAtLeast(0f)
    val p = min((1 + smooth) * r, budget)
    val arcMeasure = 90 * (1 - smooth)
    val arcSection = sin(rad(arcMeasure / 2)) * r * sqrt(2f)
    val alpha = (90 - arcMeasure) / 2
    val p3ToP4 = r * tan(rad(alpha / 2))
    val beta = 45 * smooth
    val c = p3ToP4 * cos(rad(beta))
    val d = c * tan(rad(beta))
    val b = (p - arcSection - c - d) / 3
    return SmoothCorner(r, p, 2 * b, b, c, d, arcMeasure)
}

private fun rad(deg: Float) = Math.toRadians(deg.toDouble()).toFloat()

/**
 * One smoothed corner at ([vx], [vy]), coming in along ([ux], [uy]) and going out along ([wx], [wy]), each a unit step at
 * right angles to the other: a line to where it starts, then a curve, a short arc and a curve to [k].p along the way out.
 * It turns either way, so the same corner rounds off a shape's outside or fills in where a tab leaves an edge.
 */
internal fun Path.smoothCornerTo(vx: Float, vy: Float, ux: Float, uy: Float, wx: Float, wy: Float, k: SmoothCorner) {
    lineTo(vx - ux * k.p, vy - uy * k.p)
    if (k.r <= 0f) return
    // Steps given along the way in (x) and the way out (y), turned into the path's own.
    fun cubic(x1: Float, y1: Float, x2: Float, y2: Float, x3: Float, y3: Float) =
        relativeCubicTo(x1 * ux + y1 * wx, x1 * uy + y1 * wy, x2 * ux + y2 * wx, x2 * uy + y2 * wy, x3 * ux + y3 * wx, x3 * uy + y3 * wy)
    k.run {
        cubic(a, 0f, a + b, 0f, a + b + c, d)
        // The arc's centre is in from the corner along both edges; clockwise on screen when the turn is.
        val cx = vx - ux * r + wx * r
        val cy = vy - uy * r + wy * r
        val clockwise = ux * wy - uy * wx > 0
        val toCorner = Math.toDegrees(kotlin.math.atan2((vy - cy).toDouble(), (vx - cx).toDouble())).toFloat()
        arcTo(Rect(cx - r, cy - r, cx + r, cy + r), if (clockwise) toCorner - arc / 2 else toCorner + arc / 2, if (clockwise) arc else -arc, false)
        cubic(d, c, d, b + c, d, a + b + c)
    }
}

/** A squircle with every corner the same. */
fun squircle(radius: Dp) = Squircle(radius)

/** A pill: the ends fully round. */
val Pill = Squircle(999.dp, smoothing = 0f)

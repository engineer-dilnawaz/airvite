package io.github.engineerdilnawaz.landrop.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import io.github.engineerdilnawaz.landrop.R

/** The wallpapers, in the order Settings shows them: Plain, then the doodle sets (drawn by apps/web/scripts/wallpapers.mts). */
val WALLPAPERS = listOf("plain" to "Plain", "doodles" to "Doodles", "tech" to "Tech", "nature" to "Nature", "food" to "Food", "travel" to "Travel")

/** A doodle set's tile; none for Plain. One picked before the doodle sets (Dots, Grid, Lines, Waves) shows as Doodles. */
private fun tileOf(id: String): Int? = when (id) {
    "plain" -> null
    "tech" -> R.drawable.wall_tech
    "nature" -> R.drawable.wall_nature
    "food" -> R.drawable.wall_food
    "travel" -> R.drawable.wall_travel
    else -> R.drawable.wall_doodles
}

/** The wall behind a chat's messages: the wall colour with its doodles, as picked in Settings → Chats → Appearance. */
@Composable
fun ChatWallpaper(id: String, modifier: Modifier = Modifier) = Wall(id, 1f, modifier)

/**
 * The wall colour and, over it, the doodle tile drawn once into a picture and repeated, so a long chat scrolls over it
 * at no cost. `scale` shrinks it for the small previews in Settings.
 */
@Composable
fun Wall(id: String, scale: Float, modifier: Modifier = Modifier) {
    val wall = colors.wall
    val res = tileOf(id)
    if (res == null) return Box(modifier.drawBehind { drawRect(wall) })
    val ink = colors.doodle
    val density = LocalDensity.current
    val painter = rememberVectorPainter(ImageVector.vectorResource(res))
    val brush = remember(res, ink, density, scale) {
        val side = (with(density) { TILE.toPx() } * scale).toInt().coerceAtLeast(1)
        val picture = ImageBitmap(side, side)
        CanvasDrawScope().draw(Density(density.density), LayoutDirection.Ltr, Canvas(picture), Size(side.toFloat(), side.toFloat())) {
            with(painter) { draw(size, colorFilter = ColorFilter.tint(ink)) }
        }
        ShaderBrush(ImageShader(picture, TileMode.Repeated, TileMode.Repeated))
    }
    Box(modifier.drawBehind {
        drawRect(wall)
        drawRect(brush)
    })
}

/** The tile's side, as the drawables are drawn. */
private val TILE = 420.dp

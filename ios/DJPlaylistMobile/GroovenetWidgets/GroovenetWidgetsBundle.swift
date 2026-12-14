import SwiftUI
import WidgetKit

/// One `Widget` per kind; Now Playing and a playlist widget join here later.
@main
struct GroovenetWidgetsBundle: WidgetBundle {
    var body: some Widget {
        SpinsWidget()
    }
}
